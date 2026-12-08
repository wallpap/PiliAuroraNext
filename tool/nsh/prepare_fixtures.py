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
SYNC_START = 2
SYNC_INTERVAL = 3
SYNC_DURATION_MS = 100
SAMPLE_RATE = 48_000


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


def generate(
    destination: Path,
    resolution: str,
    fps: int,
    font: Path | None,
    *,
    alternate: bool,
    sync_markers: bool,
) -> None:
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
        if alternate:
            video_filters.append("hue=h=120")
        if font is not None:
            staged_font = staging / "timestamp.ttf"
            shutil.copyfile(font, staged_font)
            video_filters.append(
                r"drawtext=fontfile=timestamp.ttf:text='%{pts\:hms}':"
                "x=12:y=12:fontsize=24:fontcolor=white:box=1:boxcolor=black"
            )
        if sync_markers:
            # Match by frame/sample index so the leading edge has the same
            # media timestamp on both independently encoded tracks.
            start = SYNC_START * fps
            interval = SYNC_INTERVAL * fps
            length = SYNC_DURATION_MS * fps // 1000
            marker = "drawbox=x=iw*0.72:y=ih*0.12:w=iw*0.18:h=ih*0.18:t=fill"
            video_filters.extend(
                (
                    f"{marker}:c=black",
                    f"{marker}:c=white:enable='gte(n,{start})*lt(mod(n-{start},{interval}),{length})'",
                )
            )
        filter_arguments = ("-vf", ",".join(video_filters)) if video_filters else ()
        run(
            *ffmpeg,
            "-f",
            "lavfi",
            "-i",
            f"testsrc2=size={resolution}:rate={fps}:duration={DURATION}",
            *filter_arguments,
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
            str(fps * 2),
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
        frequency = 659 if alternate else 440
        audio_source = (
            f"sine=frequency={frequency}:sample_rate={SAMPLE_RATE}:"
            f"beep_factor=2:duration={DURATION}"
        )
        if sync_markers:
            start = SYNC_START * SAMPLE_RATE
            interval = SYNC_INTERVAL * SAMPLE_RATE
            length = SYNC_DURATION_MS * SAMPLE_RATE // 1000
            audio_source = (
                f"aevalsrc='gte(n,{start})*lt(mod(n-{start},{interval}),{length})"
                f"*0.125*sin(2*PI*{frequency}*t)':s={SAMPLE_RATE}:d={DURATION}"
            )
        run(
            *ffmpeg,
            "-f",
            "lavfi",
            "-i",
            audio_source,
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
        if sync_markers:
            manifest["syncMarkers"] = {
                "firstMs": SYNC_START * 1000,
                "intervalMs": SYNC_INTERVAL * 1000,
                "durationMs": SYNC_DURATION_MS,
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
        "--with-alternate",
        action="store_true",
        help="Generate a second 1080p30 pair with different colors and audio frequency.",
    )
    parser.add_argument(
        "--timestamp-font",
        type=Path,
        help="Burn a timecode with a local TTF font. FFmpeg must include drawtext.",
    )
    parser.add_argument(
        "--sync-markers",
        action="store_true",
        help="Add simultaneous flashes and audio pulses for camera/microphone capture.",
    )
    args = parser.parse_args()
    resolution, fps = {
        "1080p30": ("1920x1080", 30),
        "4k60": ("3840x2160", 60),
    }[args.profile]
    output = args.out / args.profile
    if not args.with_alternate and (output / "alternate").is_dir():
        parser.error(
            "This output already contains an alternate. Use --with-alternate or a new --out."
        )
    generate(
        output.resolve(),
        resolution,
        fps,
        args.timestamp_font,
        alternate=False,
        sync_markers=args.sync_markers,
    )
    print(output / "fixture.json")
    if args.with_alternate:
        alternate = output / "alternate"
        generate(
            alternate.resolve(),
            "1920x1080",
            30,
            args.timestamp_font,
            alternate=True,
            sync_markers=args.sync_markers,
        )
        print(alternate / "fixture.json")


if __name__ == "__main__":
    main()
