"""Generate a synthetic screen recording, OCR one frame, and retain a reference speech script.
No ASR results are fabricated. All inputs are local, original fixture content."""
import json, subprocess, shutil, tempfile
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
from atlas_studio.core import digest,identity

def run(*args): return subprocess.run(args,check=True,capture_output=True)
def main():
    root=Path('examples/media'); root.mkdir(parents=True,exist_ok=True)
    for tool in ('ffmpeg','ffprobe','espeak','tesseract'):
        if not shutil.which(tool): raise RuntimeError(f'Missing {tool}')
    text='Function: retrieve_candidates\nInput: query, top_k\nOutput: ranked evidence\nAuthority: proposal only'
    spoken='Retrieve candidates accepts a query and a top K value. It returns ranked evidence proposals.'
    img=Image.new('RGB',(960,540),'white'); draw=ImageDraw.Draw(img)
    try: font=ImageFont.truetype('DejaVuSans.ttf',42)
    except OSError: font=ImageFont.load_default(size=42)
    draw.multiline_text((40,70),text,fill='black',font=font,spacing=22)
    with tempfile.TemporaryDirectory() as tmp:
        tmp=Path(tmp); frame=tmp/'input.png'; img.save(frame); audio=tmp/'speech.wav'; video=root/'synthetic-demo.mp4'
        run('espeak','-s','135','-w',str(audio),spoken)
        run('ffmpeg','-hide_banner','-loglevel','error','-y','-loop','1','-framerate','10','-i',str(frame),'-i',str(audio),'-c:v','libx264','-pix_fmt','yuv420p','-c:a','aac','-shortest',str(video))
        capture=root/'frame-000.png'; run('ffmpeg','-hide_banner','-loglevel','error','-y','-i',str(video),'-frames:v','1',str(capture))
        ocr=run('tesseract',str(capture),'stdout').stdout.decode('utf8')
        duration=float(run('ffprobe','-v','error','-show_entries','format=duration','-of','default=noprint_wrappers=1:nokey=1',str(video)).stdout)
    p={'schema':'atlas.media.fixture.v1','origin':'SYNTHETIC','canonical_authority':False,'training_eligible':False,'video_sha256':digest(video.read_bytes()),'frame_sha256':digest(capture.read_bytes()),'frame_time_ms':0,'duration_seconds':duration,'ocr_engine':run('tesseract','--version').stdout.decode().splitlines()[0],'ocr_text':ocr,'expected_screen_text':text,'reference_speech_script':spoken,'asr_status':'NOT_RUN','asr_transcript':None,'license':'original synthetic fixture; no third-party corpus content'}
    p['receipt_id']=identity(p); (root/'receipt.json').write_text(json.dumps(p,indent=2)+'\n'); print(json.dumps(p,indent=2))
if __name__=='__main__': main()
