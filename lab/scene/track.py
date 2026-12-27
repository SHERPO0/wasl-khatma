# follows the climber's lamp through the clip: position (clip pixels) in every frame, smoothed; written to lamp.json
import json, subprocess, numpy as np, cv2
C=json.load(open('scene.json')); P=np.load('/tmp/plate2.npy',mmap_mode='r').astype(np.float32)/65535
raw=subprocess.run(['ffmpeg','-v','error','-i',C['clip'],'-vf','scale=810:1080:flags=area','-pix_fmt','gray16le','-f','rawvideo','-'],capture_output=True).stdout
a=np.frombuffer(raw,'<u2').reshape(-1,1080,810)[:,560:].astype(np.float32)/65535
near=cv2.resize(cv2.imread('near.png',cv2.IMREAD_UNCHANGED).astype(np.float32)/65535,(810,1080),interpolation=cv2.INTER_AREA)[560:]
hits={}; pos=None
for f in range(84,216):
    d=np.maximum(a[f]-P[f]-.03,0)*(near>.9); d[340:]=0   # the slopes only, not the valley
    d=cv2.GaussianBlur(d,(0,0),1.2)
    c=[]
    n,lab,st,ce=cv2.connectedComponentsWithStats((d>.02).astype(np.uint8))
    for k in range(1,n):
        m=lab==k; e=float(d[m].sum()); pk=np.unravel_index(np.argmax(np.where(m,d,0)),d.shape); c.append((e,float(d[pk]),int(pk[1])*2+1,int(pk[0]+560)*2+1))
    if pos is not None: c=[x for x in c if np.hypot(x[2]-pos[0],x[3]-pos[1])<150]
    if c:
        b=max(c,key=lambda x:x[0]); pos=(b[2],b[3]); hits[f]=(b[2],b[3],round(b[0],2),round(b[1],2))

fs=np.array(sorted(hits)); X=np.array([hits[f][0] for f in fs],float); Y=np.array([hits[f][1] for f in fs],float); E=np.array([hits[f][2] for f in fs],float)
g=np.arange(fs[0],fs[-1]+1); sm=lambda v,s: np.convolve(np.pad(np.interp(g,fs,v),12,mode='edge'),(lambda k:k/k.sum())(np.exp(-.5*(np.arange(-12,13)/s)**2)),'valid')
x,y=sm(X,2.6),sm(Y,2.6); e=np.interp(g,fs,np.log(E+3)); lv=1+.16*np.clip((e-np.convolve(np.pad(e,8,mode='edge'),np.ones(17)/17,'valid'))/1.2,-1,1)
json.dump({int(f):[round(float(a),1),round(float(b),1),round(float(c),3)] for f,a,b,c in zip(g,x,y,lv)},open('lamp.json','w'))
print(len(g),'frames',g[0],g[-1],' first',x[0],y[0],' last',x[-1],y[-1])
