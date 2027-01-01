"""Makes one finished «scene» video from a spec, and checks it.
   python3 make.py <spec.json> <out.mp4> [--stills]      spec: see scripts/scene-make.mjs
The film opens on the finished light (the frame every profile shows as the cover), and the voice brings it back letter by letter; the last
frame meets the first, so it loops. Two openings (spec "open"), tried against each other:
   soft    the light goes out in half a second, in silence, then the voice starts in the dark
   quick   the voice starts at once, while the light is still going down, and it goes down to dusk, not to night: on TikTok people decide
           within two seconds, and half a second of silence in the dark is a quarter of that"""
import sys, json, os, subprocess, tempfile, shutil, time
import numpy as np, cv2
HERE=os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0,HERE)
import text as T
FPS,LOOP,LEAD,QUICK=30,30,15,2; HOLD=1.85   # LEAD: frames the opening takes; QUICK: frames before the voice in a quick opening
def sh(*a,**k): return subprocess.run(a,check=True,capture_output=True,text=True,**k)
def label(surah,top,out,cx=540):
    """the surah's name in the brand's display face, with its swashes, and the wasl logo under it"""
    logo=f'{T.ROOT}/public/wasl2/logo.svg'
    css=f"position:absolute;left:{cx-540}px;right:{540-cx}px;text-align:center;color:#fff;margin:0;direction:rtl"
    f="font-family:H;font-size:40px;font-variation-settings:'wght' 300,'SWSH' 10;font-feature-settings:"+','.join(f"'ss0{i}' 1" for i in range(1,9))
    im=T.page(f'<p style="{css};{f};top:{top}px;line-height:1.6">سورة {surah}</p><div style="{css};top:{top+90}px"><img src="file://{logo}" style="width:103px;height:28px"></div>','',None,shot=out)
    return im
def prepare(spec,job):
    os.makedirs(job,exist_ok=True); pk=json.load(open(f"{spec['pack']}/pack.json")); zone=spec.get('zone') or pk['zone']
    W=[T.clean(w) for w in spec['words']]; T.LEAN['lean']=pk.get('lean',.5)
    size,P=T.compose(spec['words'],spec['costs'],zone,light_x=pk.get('light_x',pk['origin'][0]),size_max=pk.get('size_max',172))
    for p in P:   # the lettering is the mushaf's words and nothing else: kashida only stretches them
        if p['text'].replace(T.T,'')!=W[p['i']].replace(T.T,''): raise ValueError(f"the word {p['i']} was changed")
    if sorted(p['i'] for p in P)!=list(range(len(W))): raise ValueError('a word is missing')
    lt=T.letter_times(W,spec['voice']); order=sorted(range(len(P)),key=lambda i:P[i]['i']); P=[P[i] for i in order]; words=[]; arr={}
    for n,p in enumerate(P):
        m=p['mask']; x,y=p['x'],p['y']; ys,xs=np.where(m>4); a,b,c,d=ys.min(),ys.max()+1,xs.min(),xs.max()+1; m=m[a:b,c:d]; x+=c; y+=a
        if x<0 or y<0 or x+m.shape[1]>1080 or y+m.shape[0]>1920: raise ValueError('lettering leaves the picture')
        arr[f'm{n}']=m; words.append(dict(text=p['text'],x=int(x),y=int(y),ink=[float(x),float(x+m.shape[1])],box=[float(y),float(y+m.shape[0])],line=p['line'],voice=T.voice_keys(p,lt[p['i']],W[p['i']])))
    np.savez_compressed(f'{job}/words.npz',**arr); label(spec['surah'],pk.get('label',1322),f'{job}/label.png',pk.get('label_x',540))
    s,e=spec['voice'][-1]; e=max(e,spec['spoken']); tc=s+.60*(e-s); N=int(np.ceil((e+HOLD)*FPS))+LOOP
    J=dict(id=spec['id'],pack=os.path.abspath(spec['pack']),look=spec['look'],size=size,words=words,climax=round(tc,3),voice_end=round(e,3),frames=N,seed=spec.get('seed',1),open=spec.get('open','soft'),lead=QUICK if spec.get('open')=='quick' else LEAD)
    json.dump(J,open(f'{job}/job.json','w'),ensure_ascii=False,indent=1); return J
count=lambda J: J['frames']-LOOP+J['lead'] if J['open']=='quick' else J['frames']   # frames to draw
def render(job,J,procs=None):
    procs=procs or os.cpu_count(); N=count(J); k=min(procs*2,max(1,N//40)); cuts=[round(i*N/k) for i in range(k+1)]; run=[]; todo=list(range(k)); done=[]
    subprocess.run([sys.executable,f'{HERE}/engine.py','still',job,'0'],check=True,capture_output=True)   # compiles the core and unpacks the footage once
    while todo or run:
        while todo and len(run)<procs:
            i=todo.pop(0); run.append((i,subprocess.Popen([sys.executable,f'{HERE}/engine.py','part',job,str(cuts[i]),str(cuts[i+1]),f'{job}/p{i:02d}.mp4'],stdout=subprocess.DEVNULL,stderr=open(f'{job}/p{i:02d}.log','w'))))
        for r in run[:]:
            if r[1].poll() is not None:
                run.remove(r)
                if r[1].returncode: raise RuntimeError(open(f'{job}/p{r[0]:02d}.log').read()[-800:])
                done.append(r[0])
        time.sleep(.2)
    return [f'{job}/p{i:02d}.mp4' for i in range(k)]
def assemble(job,J,parts,wav,out):
    N=J['frames']; cut=N-LOOP; secs=(cut+J['lead'])/FPS; open(f'{job}/l.txt','w').write(''.join(f"file '{os.path.abspath(p)}'\n" for p in parts)); ms=J['lead']*1000//FPS
    V=f"[0:v]split[x][y];[x]select='gte(n,{cut})*not(mod(n-{cut},2))',setpts=N/{FPS}/TB[p];[y]select='lt(n,{cut})',setpts=N/{FPS}/TB[q];[p][q]concat=n=2:v=1:a=0,fps={FPS}[v]"
    if J['open']=='quick': V='[0:v]null[v]'   # drawn in the order it plays
    E='-c:v libx264 -preset medium -tune grain -bf 0 -g 60 -b:v 17M -maxrate 23M -bufsize 32M -pix_fmt yuv420p -profile:v high -level 4.2 -colorspace bt709 -color_primaries bt709 -color_trc bt709'.split(); src=['-f','concat','-safe','0','-i',f'{job}/l.txt']
    sh('ffmpeg','-v','error','-y',*src,'-filter_complex',V,'-map','[v]',*E,'-pass','1','-passlogfile',f'{job}/x','-an','-f','null','-')
    sh('ffmpeg','-v','error','-y',*src,'-i',wav,'-filter_complex',f"{V};[1:a]aformat=channel_layouts=stereo,adelay={ms}|{ms},apad=whole_dur={secs:.3f},atrim=0:{secs:.3f}[a]",'-map','[v]','-map','[a]',*E,'-pass','2','-passlogfile',f'{job}/x','-c:a','aac','-b:a','192k','-movflags','+faststart',f'{job}/o.mp4'); shutil.move(f'{job}/o.mp4',out); return secs
def look_at(job,J,out,secs):
    """everything a person would check before posting it; returns the list of problems"""
    bad=[]; pr=json.loads(sh('ffprobe','-v','error','-show_entries','stream=codec_type,codec_name,width,height,r_frame_rate,nb_frames,duration:format=duration,size','-of','json',out).stdout); v=[x for x in pr['streams'] if x['codec_type']=='video'][0]; au=[x for x in pr['streams'] if x['codec_type']=='audio']
    if (v['width'],v['height'],v['r_frame_rate'])!=(1080,1920,'30/1'): bad.append(f"picture is {v['width']}x{v['height']} at {v['r_frame_rate']}")
    if abs(float(pr['format']['duration'])-secs)>.12 or abs(int(v['nb_frames'])-round(secs*FPS))>1: bad.append(f"length {pr['format']['duration']} s / {v['nb_frames']} frames, expected {secs:.2f} s")
    if float(pr['format']['size'])>95e6: bad.append('file too big')
    if not au: bad.append('no sound')
    else:
        e=subprocess.run(['ffmpeg','-hide_banner','-nostats','-i',out,'-af','ebur128=peak=true','-f','null','-'],capture_output=True,text=True).stderr; t=e[e.rindex('Summary:'):]; g=lambda k: float(t.split(k)[1].split()[0]); I,pk=g('I:'),g('Peak:'); J['loudness'],J['peak']=I,pk
        if not -17.5<=I<=-11.5: bad.append(f'loudness {I} LUFS')
        if pk>0: bad.append(f'peak {pk} dBFS')
        raw=subprocess.run(['ffmpeg','-v','error','-i',out,'-ac','1','-ar','8000','-f','s16le','-'],capture_output=True).stdout; a=np.abs(np.frombuffer(raw,'<i2').astype(float)); q=lambda x,y: float(np.sqrt((a[int(x*8000):int(y*8000)]**2).mean()+1)) if y>x else 0.
        at=J['lead']/FPS; body=q(at,at+J['voice_end'])
        if J['open']=='soft' and q(0,.42)>body*.12: bad.append('sound before the voice starts')
        if J['open']=='quick' and q(at,at+.5)<body*.10: bad.append('the voice starts late')
        if q(secs-.35,secs)>body*.12: bad.append('the voice is cut at the end')
    # the pictures: small, all of them
    raw=subprocess.run(['ffmpeg','-v','error','-i',out,'-vf','scale=108:192:flags=area','-pix_fmt','gray','-f','rawvideo','-'],capture_output=True).stdout; f=np.frombuffer(raw,np.uint8).reshape(-1,192,108).astype(float); m=f.mean((1,2)); d=np.abs(np.diff(f,axis=0)).mean((1,2)); N=len(f)
    if m.min()<3: bad.append(f'a black frame at {int(m.argmin())}')
    if (d<.004).any(): bad.append('the picture stands still')
    if d[LEAD+2:].max()>9: bad.append(f'a jump at frame {int(d[LEAD+2:].argmax())+LEAD+2}')
    seam=float(np.abs(f[-1]-f[0]).mean()); 
    if seam>max(4.,3*np.median(d)): bad.append(f'the loop does not close ({seam:.1f})')
    if m[-1]<m[LEAD+2]*1.15: bad.append('the light does not rise')
    # the lettering: bright against what is right around it, once it is lit
    z=np.load(f'{job}/words.npz'); al=np.zeros((1920,1080),np.uint8)
    for i,w in enumerate(J['words']): k=z[f'm{i}']; al[w['y']:w['y']+k.shape[0],w['x']:w['x']+k.shape[1]]=np.maximum(al[w['y']:w['y']+k.shape[0],w['x']:w['x']+k.shape[1]],k)
    g=subprocess.run(['ffmpeg','-v','error','-ss',f'{secs-.1:.3f}','-i',out,'-frames:v','1','-pix_fmt','gray','-f','rawvideo','-'],capture_output=True).stdout; g=np.frombuffer(g,np.uint8).reshape(1920,1080).astype(float)/255; lo=1
    for i,w in enumerate(J['words']):
        x0,x1,y0,y1=max(0,w['x']-20),w['x']+z[f'm{i}'].shape[1]+20,max(0,w['y']-20),w['y']+z[f'm{i}'].shape[0]+20; A,G=al[y0:y1,x0:x1],g[y0:y1,x0:x1]; ring=(cv2.dilate(A,np.ones((25,25),np.uint8))>60)&(cv2.dilate(A,np.ones((5,5),np.uint8))<20); lo=min(lo,float(np.median(G[A>230])-np.percentile(G[ring],85)))
        if w['x']<44 or w['x']+z[f'm{i}'].shape[1]>1036 or w['y']<150: bad.append('a word leaves the safe area')
    J['contrast']=round(lo,2)
    if lo<.26: bad.append(f'a word is hard to read ({lo:.2f})')
    return bad
if __name__=='__main__':
    spec=json.load(open(sys.argv[1])); out=sys.argv[2]; job=spec.get('job') or tempfile.mkdtemp(prefix='scene-'); t0=time.time(); J=prepare(spec,job); print(spec['id'],'size',J['size'],'lines',J['words'][-1]['line']+1,'frames',J['frames'],f'prepared in {time.time()-t0:.1f}s',job,flush=True)
    if '--stills' in sys.argv: sys.exit()
    t0=time.time(); parts=render(job,J); t1=time.time(); secs=assemble(job,J,parts,spec['wav'],out); t2=time.time(); bad=look_at(job,J,out,secs)
    print(f'rendered in {t1-t0:.0f}s, joined in {t2-t1:.0f}s, {secs:.1f}s long, contrast {J["contrast"]}, {J.get("loudness")} LUFS',flush=True)
    json.dump(dict(seconds=round(secs,2),size=J['size'],contrast=J['contrast'],loudness=J.get('loudness'),bytes=os.path.getsize(out),problems=bad,cover=round(secs-.4,2)),open(out+'.json','w'),ensure_ascii=False)
    for b in bad: print('PROBLEM',b,flush=True)
    if not spec.get('keep'): shutil.rmtree(job,ignore_errors=True)
    sys.exit(3 if bad else 0)
