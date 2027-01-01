"""Disposable dashboard data for the manager's --test mode."""

import json
from datetime import timedelta

from .models import DeviceSettings, Inventory, VideoInfo
from .probe import video_args
from .queue import input_paths, now, outputs
from .scheduler import stage, stage_estimate
from .storage import waiting_table

# Type, worker, then distinct titles for waiting, running, failed and completed.
SAMPLES = [
    ("video", "studio", "Coast", "Harbor", "Summit", "Forest"),
    ("photo", "gallery", "Sunrise", "Meadow", "Lake", "Glacier"),
    ("whisper", "booth", "Lecture", "Podcast", "Briefing", "Keynote"),
    ("whisper_llm", "language", "Seminar", "Workshop", "Panel", "Debate"),
    ("whisper_video", "editing", "Tutorial", "Concert", "Recital", "Trailer"),
    ("whisper_video_llm", "cinema", "Interview", "Documentary", "Festival", "Feature"),
    ("llm", "translator", "Tour", "Walk", "Journey", "Expedition"),
]


def seed(queue):
    db = queue.db
    timestamp = now()
    contact = int(timestamp.timestamp())
    expires = contact + queue.system.expiry_seconds
    with db:
        for task_type, device, *_ in SAMPLES:
            if task_type == "llm":
                continue
            inventory = Inventory(
                name=device,
                cpu="Apple M2",
                cores=8,
                gpu="Apple M2",
                memory=16 * 1024**3,
                os="macOS",
                tools={"ffmpeg": "7.1", "whisper": "1.7"},
                plugins={},
                ffmpeg=True,
                whisper=True,
                whisper_gpu=True,
                benchmark_seconds=2.4,
            )
            config = DeviceSettings(alias=f"{device.title()} Mac", asr_model="/models/whisper.bin")
            # Keep simulated workers online without real heartbeats during the preview.
            db.execute(
                "INSERT INTO devices(id,config,inventory,paused,seen) VALUES(?,?,?,0,?)",
                (device, config.model_dump_json(), inventory.model_dump_json(), expires),
            )
            db.execute(
                "INSERT INTO device_auth(device,contact,expires) VALUES(?,?,?)",
                (device, contact, expires),
            )
        db.execute(
            """INSERT INTO virtual_devices(id,alias,base_url,api_key,model)
               VALUES('translator','Subtitle translator','https://example.invalid/v1','','demo')"""
        )

    settings = queue.transcode.model_dump()
    frame = dict(
        width=1920,
        height=1080,
        sar="1:1",
        pix_fmt="yuv420p",
        color_space="bt709",
        color_transfer="bt709",
        color_primaries="bt709",
    )
    clip = VideoInfo(
        **frame,
        path="/media/Coast.mov",
        size=240000000,
        codec="h264",
        bit_rate=8000000,
        frame_rate=24,
        duration=240,
        audio_bit_rate=192000,
    )
    args = video_args([clip], tolerance=0.13).model_dump()

    def sample(task_type, name):
        if task_type == "llm":
            return dict(
                type="llm",
                input=f"/media/{name}.en.srt",
                output=f"/exports/{name}.fr.srt",
                args=dict(original="en", destination="fr"),
                worker_id="translator",
                input_bytes=18000,
            )
        if task_type == "photo":
            return dict(
                type="photo",
                input=[
                    dict(
                        frame,
                        path=f"/media/{stem}.jpg",
                        size=size,
                        output_name=stem,
                        sar_fix="",
                        output_pix_fmt="yuv420p",
                        zscale="zscale=matrix=bt709",
                        rotate=None,
                    )
                    for stem, size in [(name, 3400000), (f"{name} 2", 4100000)]
                ],
                output="/exports",
                args=dict(crf=settings["crf"], cpu_used=settings["cpu_used"]),
                settings=settings,
            )
        return dict(
            type=task_type,
            input=[dict(clip.model_dump(mode="json"), path=f"/media/{name}.mov")],
            output=f"/exports/{name}.mp4",
            args=dict(
                args,
                subtitle="en" if "whisper" in task_type else None,
                tran="zh-CN" if "llm" in task_type else None,
            ),
            settings=settings,
        )

    pool = queue.pool()

    def move_job(uid, state, device):
        row = db.execute("SELECT type,estimates FROM waiting WHERE uid=?", (uid,)).fetchone()
        kind = stage(row["type"])
        table = waiting_table(row["type"])
        plan = json.loads(row["estimates"])[device]
        db.execute(
            f"""INSERT INTO jobs(uid,type,kind,payload,sort,priority,retry,errors,state,device,
                phase,estimate,worker_name,dispatch_eta,parent_uid)
                SELECT uid,type,?,payload,sort,priority,retry,errors,?,?,?,?,?,?,parent_uid
                FROM {table} WHERE uid=?""",
            (
                kind,
                state,
                device,
                kind,
                json.dumps(plan),
                pool[device]["name"],
                stage_estimate(plan),
                uid,
            ),
        )
        db.execute(f"DELETE FROM {table} WHERE uid=?", (uid,))

    with db:
        waiting = {}
        for index, (task_type, device, pending, active, error, done) in enumerate(SAMPLES):
            kind = stage(task_type)
            waiting[task_type] = sample(task_type, pending)
            queue.enqueue(waiting[task_type])

            uid = queue.enqueue(sample(task_type, active))
            move_job(uid, "running", device)
            detail = {
                "video": "Encoding frame 2304 / 5760",
                "photo": "Encoding image 1 / 2",
                "whisper": "Transcribing 01:36 / 04:00",
                "llm": "Translating 80 / 200 cues",
            }[kind]
            db.execute(
                """UPDATE jobs SET lease=?,started=?,progress=40,eta=120,detail=? WHERE uid=?""",
                (f"debug-running-{uid}", contact - 45, detail, uid),
            )

            failed = sample(task_type, error)
            messages = {
                "video": "FFmpeg exited with status 1",
                "photo": f"Input checksum mismatch on worker: {input_paths(failed)[0]}",
                "whisper": "Whisper could not load the recognition model",
                "llm": "Translation provider timed out",
            }
            uid = queue.enqueue(failed)
            parts = db.execute(
                "SELECT uid,type FROM waiting WHERE uid=? OR parent_uid=?", (uid, uid)
            ).fetchall()
            finished = (timestamp - timedelta(minutes=index)).isoformat()
            for part in parts:
                move_job(part["uid"], "failed", device)
                message = messages[stage(part["type"])]
                db.execute(
                    "UPDATE jobs SET finished=?,errors=? WHERE uid=?",
                    (finished, json.dumps([message]), part["uid"]),
                )

            completed = sample(task_type, done)
            finished = (timestamp - timedelta(minutes=20 + index)).isoformat()
            destinations = outputs(kind, completed)
            seconds = {"video": 720, "photo": 3, "whisper": 67, "llm": 120}[kind]
            result = dict(
                type=kind,
                input=completed["input"],
                args=completed["args"],
                output=str(destinations[0]),
                total_consumed=str(timedelta(seconds=seconds)),
                finished_time=finished,
            )
            if kind == "video":
                result["output"] = dict(
                    completed["input"][0],
                    path=completed["output"],
                    codec="av1",
                    size=125000000,
                    bit_rate=4000000,
                )
            elif kind == "photo":
                result["output"] = [
                    dict(frame, path=str(path), size=image["size"] // 3)
                    for path, image in zip(destinations, completed["input"], strict=True)
                ]
            elif kind == "whisper":
                result.update(input=input_paths(completed), args=completed["args"]["subtitle"])
            uid = queue.enqueue(completed)
            move_job(uid, "completed", device)
            db.execute(
                "UPDATE jobs SET progress=100,finished=?,result=? WHERE uid=?",
                (finished, json.dumps(result), uid),
            )

        for phase, task, seconds in [
            ("video", waiting["video"], 720),
            ("audio", waiting["whisper_video_llm"], 3),
            ("whisper", waiting["whisper_video_llm"], 64),
            ("photo", waiting["photo"], [1.2, 1.5]),
            ("llm", waiting["llm"], 120),
        ]:
            device = "translator" if phase == "llm" else "studio"
            plan = queue.estimator.estimate(phase, task, pool[device], queue.translator)
            queue.estimator.record(
                device, plan, seconds, photo_task=task if phase == "photo" else None
            )
