/*
 * SPDX-FileCopyrightText: 2026 Espressif Systems (Shanghai) CO LTD
 *
 * SPDX-License-Identifier: Apache-2.0
 */

// Lives in org.webrtc on purpose: HardwareVideoEncoder's collaborators
// (MediaCodecWrapper, MediaCodecUtils, the bitrate adjusters) are
// package-private in libwebrtc, and this is the supported way to reuse them.
package org.webrtc

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaCodecList
import android.media.MediaCrypto
import android.media.MediaFormat
import android.os.Bundle
import android.view.Surface
import java.nio.ByteBuffer

/**
 * Video encoder factory that pins hardware H.264 encoding to Baseline profile.
 *
 * libwebrtc only sets a MediaCodec profile when Constrained High is negotiated;
 * for Baseline it relies on the vendor default, which on MediaTek encoders is
 * High. The ESP32 camera decodes in software (tinyH264) and accepts Baseline
 * only, so the phone-camera feed was rejected frame by frame. This factory
 * builds libwebrtc's own HardwareVideoEncoder with a MediaCodec wrapper that
 * adds KEY_PROFILE / KEY_LEVEL before configure(). Every other codec is
 * delegated to the stock hardware and software factories.
 */
class BaselineH264EncoderFactory(private val eglContext: EglBase.Context?) : VideoEncoderFactory {
    // Created on first use: this factory is built in Application.onCreate, before
    // WebRTCModule loads the native library, and the software factory's
    // constructor is a JNI call. The proxy defers that until WebRTC is up.
    private val hardware by lazy {
        HardwareVideoEncoderFactory(
            eglContext, /* enableIntelVp8Encoder = */ false, /* enableH264HighProfile = */ false
        )
    }
    private val software: VideoEncoderFactory by lazy {
        com.oney.WebRTCModule.webrtcutils.SoftwareVideoEncoderFactoryProxy()
    }

    override fun createEncoder(info: VideoCodecInfo): VideoEncoder? {
        val type = runCatching { VideoCodecMimeType.valueOf(info.name) }.getOrNull()
        if (type != VideoCodecMimeType.H264) {
            return hardware.createEncoder(info) ?: software.createEncoder(info)
        }
        val codec = findHardwareH264Encoder() ?: return hardware.createEncoder(info)
        val caps = codec.getCapabilitiesForType(type.mimeType())
        val surfaceFormat = if (eglContext is EglBase14.Context) {
            MediaCodecUtils.selectColorFormat(MediaCodecUtils.TEXTURE_COLOR_FORMATS, caps)
        } else {
            null
        }
        val yuvFormat = MediaCodecUtils.selectColorFormat(MediaCodecUtils.ENCODER_COLOR_FORMATS, caps)
        Logging.d(TAG, "H.264 encoder ${codec.name} pinned to Baseline profile")
        return HardwareVideoEncoder(
            BaselineMediaCodecWrapperFactory(),
            codec.name,
            type,
            surfaceFormat,
            yuvFormat,
            info.params,
            H264_KEY_FRAME_INTERVAL_SEC,
            /* forceKeyFrameIntervalMs = */ 0,
            FramerateBitrateAdjuster(),
            eglContext as? EglBase14.Context
        )
    }

    override fun getSupportedCodecs(): Array<VideoCodecInfo> {
        val codecs = ArrayList<VideoCodecInfo>()
        codecs.addAll(hardware.supportedCodecs)
        for (sw in software.supportedCodecs) {
            if (codecs.none { it.name.equals(sw.name, ignoreCase = true) }) {
                codecs.add(sw)
            }
        }
        return codecs.toTypedArray()
    }

    private fun findHardwareH264Encoder(): MediaCodecInfo? {
        val list = runCatching { MediaCodecList(MediaCodecList.ALL_CODECS).codecInfos }.getOrNull()
            ?: return null
        return list.firstOrNull {
            it.isEncoder &&
                MediaCodecUtils.codecSupportsType(it, VideoCodecMimeType.H264) &&
                MediaCodecUtils.isHardwareAccelerated(it)
        }
    }

    /** Wraps the stock MediaCodec factory so configure() can be adjusted. */
    private class BaselineMediaCodecWrapperFactory : MediaCodecWrapperFactory {
        private val impl = MediaCodecWrapperFactoryImpl()
        override fun createByCodecName(name: String): MediaCodecWrapper =
            BaselineMediaCodecWrapper(impl.createByCodecName(name))
    }

    /** Delegates everything; adds the Baseline profile to AVC encoder formats. */
    private class BaselineMediaCodecWrapper(private val inner: MediaCodecWrapper) : MediaCodecWrapper {
        override fun configure(format: MediaFormat, surface: Surface?, crypto: MediaCrypto?, flags: Int) {
            if (format.getString(MediaFormat.KEY_MIME) == MediaFormat.MIMETYPE_VIDEO_AVC &&
                (flags and MediaCodec.CONFIGURE_FLAG_ENCODE) != 0
            ) {
                format.setInteger(MediaFormat.KEY_PROFILE, MediaCodecInfo.CodecProfileLevel.AVCProfileBaseline)
                format.setInteger(MediaFormat.KEY_LEVEL, MediaCodecInfo.CodecProfileLevel.AVCLevel31)
            }
            inner.configure(format, surface, crypto, flags)
        }

        override fun start() = inner.start()
        override fun flush() = inner.flush()
        override fun stop() = inner.stop()
        override fun release() = inner.release()
        override fun dequeueInputBuffer(timeoutUs: Long): Int = inner.dequeueInputBuffer(timeoutUs)
        override fun queueInputBuffer(index: Int, offset: Int, size: Int, presentationTimeUs: Long, flags: Int) =
            inner.queueInputBuffer(index, offset, size, presentationTimeUs, flags)
        override fun dequeueOutputBuffer(info: MediaCodec.BufferInfo, timeoutUs: Long): Int =
            inner.dequeueOutputBuffer(info, timeoutUs)
        override fun releaseOutputBuffer(index: Int, render: Boolean) = inner.releaseOutputBuffer(index, render)
        override fun getInputFormat(): MediaFormat = inner.inputFormat
        override fun getOutputFormat(): MediaFormat = inner.outputFormat
        override fun getOutputFormat(index: Int): MediaFormat = inner.getOutputFormat(index)
        override fun getInputBuffer(index: Int): ByteBuffer? = inner.getInputBuffer(index)
        override fun getOutputBuffer(index: Int): ByteBuffer? = inner.getOutputBuffer(index)
        override fun createInputSurface(): Surface = inner.createInputSurface()
        override fun setParameters(params: Bundle) = inner.setParameters(params)
        override fun getCodecInfo(): MediaCodecInfo = inner.codecInfo
    }

    private companion object {
        const val TAG = "BaselineH264EncoderFactory"
        /**
         * libwebrtc uses 20 s. The camera has no NACK/PLI path back to the phone,
         * so a keyframe lost on its 2.4 GHz link would freeze the feed for that
         * long; a short GOP recovers fast.
         *
         * 2, not 1: the codec counts this at its configured 30 fps
         * (FramerateBitrateAdjuster), so with 15 fps actually sent 1 meant an IDR
         * every ~2 s, and after each one libwebrtc skipped frames to pay for it:
         * the device showed ~20 then ~8 fps, alternating. 2 is an IDR every ~4 s,
         * half the dips, and still a few seconds to recover from a lost frame.
         */
        const val H264_KEY_FRAME_INTERVAL_SEC = 2
    }
}
