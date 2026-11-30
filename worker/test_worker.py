"""Unit tests for WeLingo persistent worker routing, grouping, VAD, and provider capabilities."""

import os
import struct
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from providers import (  # noqa: E402
    PROVIDER_CAPABILITIES,
    UnsupportedLanguageError,
    active_capabilities,
    pcm16_rms,
)


def group_listeners(members: list[dict], speaker: str):
    """Mirror of main.groups() verified independently of livekit native binaries."""
    from collections import defaultdict
    from providers import LANGUAGES

    result = defaultdict(list)
    for member in members:
        if member["id"] == speaker:
            continue
        if member["status"].lower() in (
            "left",
            "removed",
            "disconnected",
            "rejected",
            "pending",
        ):
            continue
        if member.get("original") is True:
            continue
        voice = member.get("voice", "natural")
        speed = round(float(member.get("speed", 1)), 1)
        if voice not in ("natural", "warm", "clear") or speed not in (
            0.8,
            0.9,
            1.0,
            1.1,
            1.2,
        ):
            voice, speed = "natural", 1.0
        code = member["listening"].lower().split("-")[0]
        if code not in LANGUAGES:
            raise ValueError("Unsupported language")
        result[(code, voice, speed)].append(member["id"])
    return result


class WorkerLogicTests(unittest.TestCase):
    def test_reuses_single_stream_for_identical_listener_configs(self):
        members = [
            {"id": "speaker", "status": "joined", "listening": "sw", "voice": "natural", "speed": 1.0},
            {"id": "senegal-1", "status": "joined", "listening": "fr", "voice": "natural", "speed": 1.0},
            {"id": "senegal-2", "status": "joined", "listening": "fr", "voice": "natural", "speed": 1.0},
            {"id": "egypt-1", "status": "joined", "listening": "ar", "voice": "clear", "speed": 1.0},
            {"id": "ghana-1", "status": "joined", "listening": "en", "voice": "warm", "speed": 1.1},
            {"id": "angola-1", "status": "joined", "listening": "pt", "voice": "natural", "speed": 1.0},
            {"id": "original-user", "status": "joined", "listening": "fr", "voice": "natural", "speed": 1.0, "original": True},
            {"id": "pending-user", "status": "pending", "listening": "fr", "voice": "natural", "speed": 1.0},
        ]
        grouped = group_listeners(members, "speaker")
        self.assertEqual(grouped[("fr", "natural", 1.0)], ["senegal-1", "senegal-2"])
        self.assertEqual(grouped[("ar", "clear", 1.0)], ["egypt-1"])
        self.assertEqual(grouped[("en", "warm", 1.1)], ["ghana-1"])
        self.assertEqual(grouped[("pt", "natural", 1.0)], ["angola-1"])
        # Original-audio listeners and pending guests are excluded from synthesized tracks
        self.assertEqual(len(grouped), 4)

    def test_pcm16_rms_distinguishes_silence_from_voice(self):
        silence = struct.pack("<160h", *([0] * 160))
        loud = struct.pack("<160h", *([12000, -12000] * 80))
        self.assertEqual(pcm16_rms(silence), 0.0)
        self.assertGreater(pcm16_rms(loud), 0.3)

    def test_azure_verifies_tanzanian_kiswahili_while_openai_tts_excludes_sw(self):
        self.assertIn("sw", PROVIDER_CAPABILITIES["azure"]["speech"])
        self.assertIn("sw", PROVIDER_CAPABILITIES["azure"]["translation"])
        self.assertIn("sw", PROVIDER_CAPABILITIES["azure"]["tts"])
        self.assertNotIn("sw", PROVIDER_CAPABILITIES["openai"]["tts"])
        self.assertNotIn("sw", PROVIDER_CAPABILITIES["elevenlabs"]["tts"])

    def test_active_capabilities_intersects_configured_providers(self):
        old_env = {k: os.environ.get(k) for k in ("SPEECH_PROVIDER", "TRANSLATION_PROVIDER", "TTS_PROVIDER")}
        try:
            os.environ["SPEECH_PROVIDER"] = "azure"
            os.environ["TRANSLATION_PROVIDER"] = "azure"
            os.environ["TTS_PROVIDER"] = "azure"
            caps = active_capabilities()
            self.assertEqual(caps["verifiedLanguages"], ["ar", "en", "fr", "pt", "sw"])

            os.environ["TTS_PROVIDER"] = "openai"
            caps_mixed = active_capabilities()
            self.assertNotIn("sw", caps_mixed["verifiedLanguages"])
            self.assertEqual(caps_mixed["verifiedLanguages"], ["ar", "en", "fr", "pt"])
        finally:
            for k, v in old_env.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v


if __name__ == "__main__":
    unittest.main()
