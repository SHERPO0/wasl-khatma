"""Brings the raw material of new scenes to the runner and hands back only what a scene pack needs, encrypted with the brand key:
a clean still (the median of many frames, so moving things and noise are gone) and / or a short piece of the clip.
   LIST = base64 of a gzipped JSON list of {name, id | url, still: [from, to, count], clip: [from, seconds, fps], vf}   FONT_KEY = the key
   python3 scripts/scene_raw.py   ->  out/review/raw-<name>.tar.enc"""
import base64, gzip, json, os, subprocess, tempfile
from concurrent.futures import ThreadPoolExecutor
import numpy as np, cv2
UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36'
items=json.loads(gzip.decompress(base64.b64decode(os.environ['LIST']))); os.makedirs('out/review',exist_ok=True)
sh=lambda *a,**k: subprocess.run(a,check=True,capture_output=True,**k)
def one(it):
    n=it['name']; d=tempfile.mkdtemp(); src=f'{d}/src.mp4'
    try:
        url=it.get('url') or f"https://www.pexels.com/download/video/{it['id']}/"
        sh('curl','-fsSL','--retry','3','--retry-delay','4','-A',UA,'-o',src,url,timeout=600)
        p=json.loads(sh('ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height,r_frame_rate,duration,pix_fmt,color_space,color_transfer,color_range','-of','json',src).stdout)['streams'][0]
        out=[]; vf=it.get('vf','null')
        if it.get('still'):
            a,b,c=it['still']; F=[]
            for t in np.linspace(a,b,c):
                f=f'{d}/f.png'; sh('ffmpeg','-y','-v','error','-ss',f'{t:.3f}','-i',src,'-frames:v','1','-vf',vf,'-pix_fmt','rgb48be',f); F.append(cv2.imread(f,cv2.IMREAD_UNCHANGED))
            m=np.median(np.stack(F),axis=0).astype(np.uint16) if c>1 else F[0]
            cv2.imwrite(f'{d}/still.png',m); out.append('still.png')
        if it.get('clip'):
            a,s,fps=it['clip']
            for q in (14,17,20,23):
                sh('ffmpeg','-y','-v','error','-ss',str(a),'-t',str(s),'-i',src,'-an','-vf',f'{vf},fps={fps}' if fps else vf,'-c:v','libx264','-profile:v','high10','-pix_fmt','yuv420p10le','-crf',str(q),'-preset','slow',f'{d}/clip.mp4')
                if os.path.getsize(f'{d}/clip.mp4')<32e6: break
            out.append('clip.mp4')
        json.dump({**it,'probe':p},open(f'{d}/info.json','w')); out.append('info.json')
        sh('bash','-c',f'tar -C {d} -cf - {" ".join(out)} | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:FONT_KEY -out out/review/raw-{n}.tar.enc')
        print(n,p,os.path.getsize(f'out/review/raw-{n}.tar.enc')//1000,'kB',flush=True)
    except subprocess.CalledProcessError as e: print('✖',n,e.stderr.decode()[-300:] if e.stderr else e,flush=True)
    except Exception as e: print('✖',n,e,flush=True)
with ThreadPoolExecutor(3) as ex: list(ex.map(one,items))
