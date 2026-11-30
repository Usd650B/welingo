"""Modular streaming AI provider boundaries for WeLingo's persistent audio worker.

Only finalized recognition segments reach translation. Providers are selected
independently via SPEECH_PROVIDER, TRANSLATION_PROVIDER, and TTS_PROVIDER.
Unsupported provider/language pairs raise explicit errors rather than producing
silent or degraded output.
"""

from __future__ import annotations

import asyncio
import hashlib
import io
import os
import struct
import wave
from collections.abc import AsyncIterator, Callable
from typing import TYPE_CHECKING, Protocol
from xml.sax.saxutils import escape

try:
    import httpx
except ImportError:  # Allows running pure logic unit tests without worker virtualenv
    httpx = None  # type: ignore[assignment]

if TYPE_CHECKING:
    import httpx as _httpx

try:
    import azure.cognitiveservices.speech as azure_speech
except ImportError:  # Allows running unit tests without native Azure SDK installed
    azure_speech = None  # type: ignore[assignment]


# Verified locale and neural voice catalog (prioritizing Tanzanian Kiswahili sw-TZ).
LANGUAGES: dict[str, tuple[str, str, str]] = {
    "sw": ("sw-TZ", "sw-TZ-RehemaNeural", "sw-TZ-DaudiNeural"),
    "en": ("en-US", "en-US-JennyNeural", "en-US-GuyNeural"),
    "fr": ("fr-FR", "fr-FR-DeniseNeural", "fr-FR-HenriNeural"),
    "ar": ("ar-EG", "ar-EG-SalmaNeural", "ar-EG-ShakirNeural"),
    "pt": ("pt-PT", "pt-PT-RaquelNeural", "pt-PT-DuarteNeural"),
}

LANGUAGE_NAMES: dict[str, str] = {
    "sw": "Tanzanian Kiswahili (sw-TZ)",
    "en": "English",
    "fr": "French",
    "ar": "Arabic",
    "pt": "Portuguese",
}

PROVIDER_CAPABILITIES: dict[str, dict[str, set[str]]] = {
    "azure": {
        "speech": {"sw", "en", "fr", "ar", "pt"},
        "translation": {"sw", "en", "fr", "ar", "pt"},
        "tts": {"sw", "en", "fr", "ar", "pt"},
    },
    "openai": {
        "speech": {"sw", "en", "fr", "ar", "pt"},
        "translation": {"sw", "en", "fr", "ar", "pt"},
        "tts": {"en", "fr", "ar", "pt"},
    },
    "elevenlabs": {
        "speech": set(),
        "translation": set(),
        "tts": {"en", "fr", "ar", "pt"},
    },
}


class UnsupportedLanguageError(ValueError):
    """Raised when a configured provider does not verify support for a language."""


class SpeechRecognitionProvider(Protocol):
    async def start(self) -> None: ...
    def write(self, data: bytes) -> None: ...
    async def finish(self) -> None: ...


class TranslationProvider(Protocol):
    async def translate(self, text: str, source: str, target: str) -> str: ...


class SpeechSynthesisProvider(Protocol):
    def synthesize(
        self, text: str, language: str, speaker: str, voice: str, speed: float
    ) -> AsyncIterator[bytes]: ...


def pcm16_rms(pcm: bytes) -> float:
    """Compute normalized RMS energy (0.0-1.0) of 16-bit little-endian mono PCM."""
    count = len(pcm) // 2
    if count == 0:
        return 0.0
    samples = struct.unpack(f"<{count}h", pcm[: count * 2])
    mean_sq = sum(s * s for s in samples) / count
    return (mean_sq**0.5) / 32768.0


def _pcm16_to_wav(pcm: bytes, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm)
    return buf.getvalue()


class AzureRecognition:
    """Streaming 16 kHz mono PCM speech recognition via Azure Speech SDK."""

    def __init__(
        self,
        language: str,
        emit: Callable[[str, bool], None],
        failed: Callable[[str], None],
    ):
        if azure_speech is None:
            raise RuntimeError("azure-cognitiveservices-speech package is not installed.")
        if language not in PROVIDER_CAPABILITIES["azure"]["speech"]:
            raise UnsupportedLanguageError(f"Azure Speech does not support language '{language}'.")

        config = azure_speech.SpeechConfig(
            subscription=os.environ["AZURE_SPEECH_KEY"],
            region=os.environ["AZURE_SPEECH_REGION"],
        )
        config.speech_recognition_language = LANGUAGES[language][0]
        # Set segmentation silence timeout for natural incremental phrase delivery
        config.set_property(
            azure_speech.PropertyId.Speech_SegmentationSilenceTimeoutMs, "750"
        )
        self.stream = azure_speech.audio.PushAudioInputStream(
            stream_format=azure_speech.audio.AudioStreamFormat(
                samples_per_second=16000, bits_per_sample=16, channels=1
            )
        )
        self.rec = azure_speech.SpeechRecognizer(
            speech_config=config,
            audio_config=azure_speech.audio.AudioConfig(stream=self.stream),
        )
        loop = asyncio.get_running_loop()
        self.done = asyncio.Event()
        self.rec.recognizing.connect(
            lambda evt: loop.call_soon_threadsafe(emit, evt.result.text, True)
        )
        self.rec.recognized.connect(
            lambda evt: (
                loop.call_soon_threadsafe(emit, evt.result.text, False)
                if evt.result.reason == azure_speech.ResultReason.RecognizedSpeech
                else None
            )
        )
        self.rec.session_stopped.connect(
            lambda _: loop.call_soon_threadsafe(self.done.set)
        )

        def canceled(evt):
            if evt.reason == azure_speech.CancellationReason.Error:
                loop.call_soon_threadsafe(
                    failed,
                    "Azure Speech recognition failed. Verify credentials and regional locale availability.",
                )
            loop.call_soon_threadsafe(self.done.set)

        self.rec.canceled.connect(canceled)

    async def start(self) -> None:
        await asyncio.to_thread(lambda: self.rec.start_continuous_recognition_async().get())

    def write(self, data: bytes) -> None:
        self.stream.write(data)

    async def finish(self) -> None:
        self.stream.close()
        try:
            await asyncio.wait_for(self.done.wait(), timeout=4)
        finally:
            await asyncio.to_thread(lambda: self.rec.stop_continuous_recognition_async().get())


class OpenAIRecognition:
    """VAD-chunked speech recognition adapter using OpenAI Audio Transcriptions."""

    def __init__(
        self,
        language: str,
        emit: Callable[[str, bool], None],
        failed: Callable[[str], None],
        client: httpx.AsyncClient,
    ):
        if language not in PROVIDER_CAPABILITIES["openai"]["speech"]:
            raise UnsupportedLanguageError(f"OpenAI STT does not support language '{language}'.")
        self.language = language
        self.emit = emit
        self.failed = failed
        self.client = client
        self.api_key = os.environ.get("OPENAI_API_KEY") or os.environ["AI_PROVIDER_API_KEY"]
        self.model = os.environ.get("OPENAI_STT_MODEL", "gpt-4o-mini-transcribe")
        self._buffer = bytearray()
        self._has_speech = False
        self._silence_frames = 0
        self._pending: set[asyncio.Task[None]] = set()

    async def start(self) -> None:
        self._buffer.clear()

    def write(self, data: bytes) -> None:
        energy = pcm16_rms(data)
        if energy >= 0.015:
            self._has_speech = True
            self._silence_frames = 0
            self._buffer.extend(data)
        elif self._has_speech:
            self._buffer.extend(data)
            self._silence_frames += 1

        # Flush on natural pause (~650ms) or max 4.5s utterance segment
        if self._has_speech and (
            self._silence_frames >= 32 or len(self._buffer) >= 16000 * 2 * 4.5
        ):
            chunk = bytes(self._buffer)
            self._buffer.clear()
            self._has_speech = False
            self._silence_frames = 0
            task = asyncio.create_task(self._transcribe(chunk))
            self._pending.add(task)
            task.add_done_callback(self._pending.discard)

    async def _transcribe(self, pcm: bytes) -> None:
        if len(pcm) < 6400:  # < 200ms audio
            return
        try:
            wav_bytes = _pcm16_to_wav(pcm, 16000)
            res = await self.client.post(
                "https://api.openai.com/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {self.api_key}"},
                data={"model": self.model, "language": self.language},
                files={"file": ("segment.wav", wav_bytes, "audio/wav")},
            )
            res.raise_for_status()
            text = (res.json().get("text") or "").strip()
            if text:
                self.emit(text, False)
        except Exception:
            self.failed("OpenAI speech recognition failed. Verify OPENAI_API_KEY and network access.")

    async def finish(self) -> None:
        if self._has_speech and self._buffer:
            chunk = bytes(self._buffer)
            self._buffer.clear()
            self._has_speech = False
            await self._transcribe(chunk)
        if self._pending:
            await asyncio.gather(*list(self._pending), return_exceptions=True)


class AzureTranslation:
    """Multilingual text translation via Microsoft Azure Translator v3."""

    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    async def translate(self, text: str, source: str, target: str) -> str:
        if source == target:
            return text
        response = await self.client.post(
            "https://api.cognitive.microsofttranslator.com/translate",
            params={"api-version": "3.0", "from": source, "to": target},
            headers={
                "Ocp-Apim-Subscription-Key": os.environ["AZURE_TRANSLATOR_KEY"],
                "Ocp-Apim-Subscription-Region": os.environ["AZURE_TRANSLATOR_REGION"],
            },
            json=[{"Text": text}],
        )
        response.raise_for_status()
        return response.json()[0]["translations"][0]["text"]


class OpenAITranslation:
    """Tone- and domain-preserving conversational translation via OpenAI."""

    def __init__(self, client: httpx.AsyncClient):
        self.client = client
        self.api_key = os.environ.get("OPENAI_API_KEY") or os.environ["AI_PROVIDER_API_KEY"]
        self.model = os.environ.get("OPENAI_TRANSLATION_MODEL", "gpt-4o-mini")

    async def translate(self, text: str, source: str, target: str) -> str:
        if source == target:
            return text
        src_name = LANGUAGE_NAMES.get(source, source)
        dst_name = LANGUAGE_NAMES.get(target, target)
        system_prompt = (
            f"You are a live spoken-conversation interpreter translating from {src_name} "
            f"into natural spoken {dst_name}. Preserve original meaning, conversational tone, "
            "proper names, numbers, locations, football terminology, and idioms. "
            "When outputting Kiswahili, use natural Tanzanian Kiswahili. "
            "Return ONLY the translated spoken text with no explanations or quotes."
        )
        response = await self.client.post(
            "https://api.openai.com/v1/chat/completions",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json={
                "model": self.model,
                "temperature": 0.2,
                "messages": [
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": text},
                ],
            },
        )
        response.raise_for_status()
        return response.json()["choices"][0]["message"]["content"].strip()


class AzureSynthesis:
    """Streaming 24 kHz mono PCM neural speech synthesis via Azure Speech REST."""

    def __init__(self, client: httpx.AsyncClient):
        self.client = client

    async def synthesize(
        self, text: str, language: str, speaker: str, voice: str, speed: float
    ) -> AsyncIterator[bytes]:
        if language not in PROVIDER_CAPABILITIES["azure"]["tts"]:
            raise UnsupportedLanguageError(f"Azure TTS does not support language '{language}'.")
        locale, clear_voice, warm_voice = LANGUAGES[language]
        index = hashlib.sha256(speaker.encode()).digest()[0] % 2
        selected = {
            "natural": (clear_voice, warm_voice)[index],
            "warm": warm_voice,
            "clear": clear_voice,
        }.get(voice, clear_voice)
        rate = round((speed - 1.0) * 100)
        ssml = (
            f'<speak version="1.0" xml:lang="{locale}">'
            f'<voice name="{selected}">'
            f'<prosody rate="{rate:+d}%">{escape(text)}</prosody>'
            "</voice></speak>"
        )
        region = os.environ["AZURE_SPEECH_REGION"]
        async with self.client.stream(
            "POST",
            f"https://{region}.tts.speech.microsoft.com/cognitiveservices/v1",
            content=ssml.encode("utf-8"),
            headers={
                "Ocp-Apim-Subscription-Key": os.environ["AZURE_SPEECH_KEY"],
                "X-Microsoft-OutputFormat": "raw-24khz-16bit-mono-pcm",
                "Content-Type": "application/ssml+xml",
                "User-Agent": "WeLingo",
            },
        ) as response:
            response.raise_for_status()
            async for chunk in response.aiter_bytes(chunk_size=960):
                yield chunk


class OpenAISynthesis:
    """Streaming 24 kHz mono PCM neural TTS via OpenAI."""

    def __init__(self, client: httpx.AsyncClient):
        self.client = client
        self.api_key = os.environ.get("OPENAI_API_KEY") or os.environ["AI_PROVIDER_API_KEY"]
        self.model = os.environ.get("OPENAI_TTS_MODEL", "gpt-4o-mini-tts")

    async def synthesize(
        self, text: str, language: str, speaker: str, voice: str, speed: float
    ) -> AsyncIterator[bytes]:
        if language not in PROVIDER_CAPABILITIES["openai"]["tts"]:
            raise UnsupportedLanguageError(
                f"OpenAI TTS does not verify native '{language}' output. Use TTS_PROVIDER=azure for Tanzanian Kiswahili."
            )
        idx = hashlib.sha256(speaker.encode()).digest()[0] % 2
        selected = {
            "natural": ("alloy", "echo")[idx],
            "warm": "nova",
            "clear": "shimmer",
        }.get(voice, "alloy")
        async with self.client.stream(
            "POST",
            "https://api.openai.com/v1/audio/speech",
            headers={"Authorization": f"Bearer {self.api_key}"},
            json={
                "model": self.model,
                "input": text,
                "voice": selected,
                "speed": speed,
                "response_format": "pcm",
            },
        ) as response:
            response.raise_for_status()
            async for chunk in response.aiter_bytes(chunk_size=960):
                yield chunk


class ElevenLabsSynthesis:
    """Streaming 24 kHz mono PCM neural TTS via ElevenLabs."""

    DEFAULT_VOICES = {
        "natural_a": "21m00Tcm4TlvDq8ikWAM",
        "natural_b": "AZnzlk1XvdvUeBnXmlld",
        "warm": "EXAVITQu4vr4xnSDxMaL",
        "clear": "ErXwobaYiN019PkySvjV",
    }

    def __init__(self, client: httpx.AsyncClient):
        self.client = client
        self.api_key = os.environ["ELEVENLABS_API_KEY"]

    async def synthesize(
        self, text: str, language: str, speaker: str, voice: str, speed: float
    ) -> AsyncIterator[bytes]:
        if language not in PROVIDER_CAPABILITIES["elevenlabs"]["tts"]:
            raise UnsupportedLanguageError(
                f"ElevenLabs does not verify Tanzanian '{language}' output. Use TTS_PROVIDER=azure for Kiswahili."
            )
        idx = hashlib.sha256(speaker.encode()).digest()[0] % 2
        voice_id = {
            "natural": (
                os.environ.get("ELEVENLABS_VOICE_A", self.DEFAULT_VOICES["natural_a"]),
                os.environ.get("ELEVENLABS_VOICE_B", self.DEFAULT_VOICES["natural_b"]),
            )[idx],
            "warm": os.environ.get("ELEVENLABS_VOICE_WARM", self.DEFAULT_VOICES["warm"]),
            "clear": os.environ.get("ELEVENLABS_VOICE_CLEAR", self.DEFAULT_VOICES["clear"]),
        }.get(voice, self.DEFAULT_VOICES["clear"])

        async with self.client.stream(
            "POST",
            f"https://api.elevenlabs.io/v1/text-to-speech/{voice_id}/stream",
            params={"output_format": "pcm_24000"},
            headers={
                "xi-api-key": self.api_key,
                "Content-Type": "application/json",
            },
            json={
                "text": text,
                "model_id": "eleven_multilingual_v2",
                "voice_settings": {
                    "stability": 0.55,
                    "similarity_boost": 0.75,
                    "speed": max(0.75, min(speed, 1.2)),
                },
            },
        ) as response:
            response.raise_for_status()
            async for chunk in response.aiter_bytes(chunk_size=960):
                yield chunk


def active_capabilities() -> dict[str, object]:
    speech_p = os.getenv("SPEECH_PROVIDER", "azure").lower()
    trans_p = os.getenv("TRANSLATION_PROVIDER", "azure").lower()
    tts_p = os.getenv("TTS_PROVIDER", "azure").lower()

    speech_langs = PROVIDER_CAPABILITIES.get(speech_p, {}).get("speech", set())
    trans_langs = PROVIDER_CAPABILITIES.get(trans_p, {}).get("translation", set())
    tts_langs = PROVIDER_CAPABILITIES.get(tts_p, {}).get("tts", set())
    verified = sorted(speech_langs & trans_langs & tts_langs)

    return {
        "providers": {
            "speech": speech_p,
            "translation": trans_p,
            "tts": tts_p,
        },
        "verifiedLanguages": verified,
    }


def providers(client: httpx.AsyncClient):
    """Build configured STT factory, TranslationProvider, and SpeechSynthesisProvider."""
    for name in (
        "LIVEKIT_URL",
        "LIVEKIT_API_KEY",
        "LIVEKIT_API_SECRET",
        "WORKER_AUTH_SECRET",
        "NEXT_PUBLIC_APP_URL",
    ):
        if not os.environ.get(name):
            raise RuntimeError(f"Missing required worker environment variable: {name}")

    speech_p = os.getenv("SPEECH_PROVIDER", "azure").lower()
    trans_p = os.getenv("TRANSLATION_PROVIDER", "azure").lower()
    tts_p = os.getenv("TTS_PROVIDER", "azure").lower()

    if speech_p == "azure":
        for k in ("AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION"):
            if not os.environ.get(k):
                raise RuntimeError(f"SPEECH_PROVIDER=azure requires {k}")

        def speech_factory(lang, emit, failed):
            return AzureRecognition(lang, emit, failed)

    elif speech_p == "openai":
        if not (os.environ.get("OPENAI_API_KEY") or os.environ.get("AI_PROVIDER_API_KEY")):
            raise RuntimeError("SPEECH_PROVIDER=openai requires OPENAI_API_KEY or AI_PROVIDER_API_KEY")

        def speech_factory(lang, emit, failed):
            return OpenAIRecognition(lang, emit, failed, client)

    else:
        raise RuntimeError(
            f"Unsupported SPEECH_PROVIDER='{speech_p}'. Supported adapters: azure, openai."
        )

    if trans_p == "azure":
        for k in ("AZURE_TRANSLATOR_KEY", "AZURE_TRANSLATOR_REGION"):
            if not os.environ.get(k):
                raise RuntimeError(f"TRANSLATION_PROVIDER=azure requires {k}")
        translation_adapter: TranslationProvider = AzureTranslation(client)
    elif trans_p == "openai":
        if not (os.environ.get("OPENAI_API_KEY") or os.environ.get("AI_PROVIDER_API_KEY")):
            raise RuntimeError("TRANSLATION_PROVIDER=openai requires OPENAI_API_KEY or AI_PROVIDER_API_KEY")
        translation_adapter = OpenAITranslation(client)
    else:
        raise RuntimeError(
            f"Unsupported TRANSLATION_PROVIDER='{trans_p}'. Supported adapters: azure, openai."
        )

    if tts_p == "azure":
        for k in ("AZURE_SPEECH_KEY", "AZURE_SPEECH_REGION"):
            if not os.environ.get(k):
                raise RuntimeError(f"TTS_PROVIDER=azure requires {k}")
        synthesis_adapter: SpeechSynthesisProvider = AzureSynthesis(client)
    elif tts_p == "openai":
        if not (os.environ.get("OPENAI_API_KEY") or os.environ.get("AI_PROVIDER_API_KEY")):
            raise RuntimeError("TTS_PROVIDER=openai requires OPENAI_API_KEY or AI_PROVIDER_API_KEY")
        synthesis_adapter = OpenAISynthesis(client)
    elif tts_p == "elevenlabs":
        if not os.environ.get("ELEVENLABS_API_KEY"):
            raise RuntimeError("TTS_PROVIDER=elevenlabs requires ELEVENLABS_API_KEY")
        synthesis_adapter = ElevenLabsSynthesis(client)
    else:
        raise RuntimeError(
            f"Unsupported TTS_PROVIDER='{tts_p}'. Supported adapters: azure, openai, elevenlabs."
        )

    return speech_factory, translation_adapter, synthesis_adapter
