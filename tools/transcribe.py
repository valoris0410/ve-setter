"""Transcribe un audio de WhatsApp (.ogg) a texto en español. Uso: python tools/transcribe.py audio.ogg"""
import sys
from faster_whisper import WhisperModel

model = WhisperModel("small", device="cpu", compute_type="int8")
segments, _ = model.transcribe(sys.argv[1], language="es", vad_filter=True)
print(" ".join(s.text.strip() for s in segments))
