"""Generate local, video-only and audio-only inputs for both playback paths."""

import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
DURATION = 36


def run(*command: str, cwd: Path | None = None) -> str:
    return subprocess.run(
        command, check=True, text=True, stdout=subprocess.PIPE, cwd=cwd
    ).stdout


def describe(path: Path, track_type: str, codec: str) -> dict:
    fields = (
        "stream=codec_type,codec_name,width,height,r_frame_rate,duration,sample_rate"
        ":format=duration"
    )
    info = json.loads(
        run("ffprobe", "-v", "error", "-show_entries", fields, "-of", "json", str(path))
    )
    streams = info["streams"]
    if (
        len(streams) != 1
        or streams[0]["codec_type"] != track_type
        or streams[0]["codec_name"] != codec
    ):
        raise ValueError(f"{path.name} has unexpected tracks: {streams}")
    duration = float(info["format"]["duration"])
    if abs(duration - DURATION) > 0.1:
        raise ValueError(f"{path.name} has duration {duration}, expected {DURATION}")
    with path.open("rb") as track:
        sha256 = hashlib.file_digest(track, "sha256").hexdigest()
    return {
        "file": path.name,
        "bytes": path.stat().st_size,
        "sha256": sha256,
        "durationSeconds": duration,
        **streams[0],
    }


def generate(destination: Path, resolution: str, fps: str, font: Path | None) -> None:
    destination.mkdir(parents=True, exist_ok=True)
    ffmpeg = (
        "ffmpeg",
        "-hide_banner",
        "-nostdin",
        "-loglevel",
        "error",
        "-filter_threads",
        "1",
    )
    # A fixed two-second GOP gives the backward-seek probe a known keyframe
    # cadence. Write the manifest last, after probing both tracks.
    with tempfile.TemporaryDirectory(dir=destination) as workspace:
        staging = Path(workspace)
        video = staging / "video.mp4"
        audio = staging / "audio.m4a"
        video_filters = []
        if font is not None:
            staged_font = staging / "timestamp.ttf"
            shutil.copyfile(font, staged_font)
            video_filters = [
                "-vf",
                (
                    r"drawtext=fontfile=timestamp.ttf:text='%{pts\:hms}':"
                    "x=12:y=12:fontsize=24:fontcolor=white:box=1:boxcolor=black"
                ),
            ]
        run(
            *ffmpeg,
            "-f",
            "lavfi",
            "-i",
            f"testsrc2=size={resolution}:rate={fps}:duration={DURATION}",
            *video_filters,
            "-an",
            "-c:v",
            "libx264",
            "-preset",
            "fast",
            "-threads",
            "1",
            "-pix_fmt",
            "yuv420p",
            "-g",
            str(int(fps) * 2),
            "-sc_threshold",
            "0",
            "-fflags",
            "+bitexact",
            "-flags:v",
            "+bitexact",
            "-movflags",
            "+faststart",
            str(video),
            cwd=staging,
        )
        run(
            *ffmpeg,
            "-f",
            "lavfi",
            "-i",
            f"sine=frequency=440:sample_rate=48000:beep_factor=2:duration={DURATION}",
            "-vn",
            "-c:a",
            "aac",
            "-b:a",
            "128k",
            "-threads",
            "1",
            "-fflags",
            "+bitexact",
            "-flags:a",
            "+bitexact",
            "-movflags",
            "+faststart",
            str(audio),
        )
        manifest = {
            "schemaVersion": 1,
            "encoder": run("ffmpeg", "-version").splitlines()[0],
            "probe": run("ffprobe", "-version").splitlines()[0],
            "video": describe(video, "video", "h264"),
            "audio": describe(audio, "audio", "aac"),
            "timestampFontSha256": (
                hashlib.sha256(staged_font.read_bytes()).hexdigest()
                if font is not None
                else None
            ),
        }
        (staging / "fixture.json").write_text(
            json.dumps(manifest, indent=2) + "\n", encoding="utf-8"
        )
        for path in (video, audio, staging / "fixture.json"):
            path.replace(destination / path.name)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--profile", choices=("1080p30", "4k60"), default="1080p30")
    parser.add_argument("--out", type=Path, default=REPO / "build/nsh/fixtures")
    parser.add_argument(
        "--timestamp-font",
        type=Path,
        help="Burn a timecode with a local TTF font. FFmpeg must include drawtext.",
    )
    args = parser.parse_args()
    resolution, fps = {
        "1080p30": ("1920x1080", "30"),
        "4k60": ("3840x2160", "60"),
    }[args.profile]
    output = args.out / args.profile
    generate(output.resolve(), resolution, fps, args.timestamp_font)
    print(output / "fixture.json")


if __name__ == "__main__":
    main()
