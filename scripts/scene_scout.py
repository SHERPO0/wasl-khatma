"""Looks at candidate clips for the scene library: contact sheets of their cover pictures, or frames spread over the clips themselves.
   python3 scripts/scene_scout.py covers|frames   (LIST = base64 of a gzipped JSON list of {id, url})   ->  out/review/sheet-<n>.jpg"""
import base64, gzip, json, os, subprocess, sys, io, urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image, ImageDraw
mode=sys.argv[1]; items=json.loads(gzip.decompress(base64.b64decode(os.environ['LIST'])))
os.makedirs('out/review',exist_ok=True)
UA={'User-Agent':'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/140 Safari/537.36'}
def cover(it):
    try:
        with urllib.request.urlopen(urllib.request.Request(it['url']+'?auto=compress&cs=tinysrgb&w=420',headers=UA),timeout=40) as r: return Image.open(io.BytesIO(r.read())).convert('RGB')
    except Exception as e: print(it['id'],e); return None
def resolve(it):
    """the file behind the site's own «Free download» button"""
    if it.get('url'): return it['url']
    r=subprocess.run(['curl','-sIL','-A',UA['User-Agent'],'-o','/dev/null','-w','%{http_code} %{url_effective}',f"https://www.pexels.com/download/video/{it['id']}/"],capture_output=True,text=True,timeout=60).stdout
    print(it['id'],r); code,u=(r.split(' ',1)+[''])[:2]
    return u if code=='200' and 'videos.pexels.com' in u else None
def frames(it):
    try:
        it['url']=resolve(it)
        if not it['url']: return None
        d=float(subprocess.run(['ffprobe','-v','error','-show_entries','format=duration','-of','csv=p=0',it['url']],capture_output=True,text=True,timeout=90).stdout or 0)
        ims=[]
        for k in range(5):
            r=subprocess.run(['ffmpeg','-v','error','-ss',f'{d*(.02+.235*k):.2f}','-i',it['url'],'-frames:v','1','-vf','scale=-2:360','-f','image2pipe','-c:v','png','-'],capture_output=True,timeout=120).stdout
            if r: ims.append(Image.open(io.BytesIO(r)).convert('RGB'))
        w=sum(i.width for i in ims)+4*(len(ims)-1); s=Image.new('RGB',(w,360)); x=0
        for i in ims: s.paste(i,(x,0)); x+=i.width+4
        p=subprocess.run(['ffprobe','-v','error','-select_streams','v:0','-show_entries','stream=width,height,r_frame_rate,nb_frames','-of','csv=p=0',it['url']],capture_output=True,text=True,timeout=90).stdout.strip()
        ImageDraw.Draw(s).text((6,342),f"{it['id']}  {p}  {d:.1f}s",fill=(255,255,0)); print(it['id'],p,d); return s
    except Exception as e: print(it['id'],e); return None
with ThreadPoolExecutor(8) as ex: got=list(zip(items,ex.map(cover if mode=='covers' else frames,items)))
if mode=='covers':
    C,R,W,H=9,4,220,220
    ok=[(i,m) for i,m in got if m]
    for s in range(0,len(ok),C*R):
        S=Image.new('RGB',(C*W,R*H),(20,20,20)); d=ImageDraw.Draw(S)
        for k,(i,m) in enumerate(ok[s:s+C*R]):
            m.thumbnail((W-6,H-20)); x,y=(k%C)*W,(k//C)*H; S.paste(m,(x+3,y+16)); d.text((x+4,y+2),str(i['id']),fill=(255,230,0))
        S.save(f'out/review/sheet-{s//(C*R)+1:02d}.jpg',quality=86)
else:
    ok=[m for _,m in got if m]
    for s in range(0,len(ok),5):
        g=ok[s:s+5]; S=Image.new('RGB',(max(m.width for m in g),sum(m.height+6 for m in g)),(20,20,20)); y=0
        for m in g: S.paste(m,(0,y)); y+=m.height+6
        S.save(f'out/review/sheet-{s//5+1:02d}.jpg',quality=86)
json.dump({'ok':len(ok),'asked':len(items),'urls':{i['id']:i.get('url') for i in items} if mode=='frames' else {}},open('out/review/report.json','w'))
