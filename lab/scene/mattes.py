"""The two masks of a scene, measured on the clip's own dawn (the camera does not move, so one of each is enough):
   sky.png   where the sky is        near.png   the near mountain, against the hazy ranges behind it
   python3 mattes.py"""
import json, os, subprocess
import numpy as np, cv2
C=json.load(open(os.environ.get('SCENE','scene.json')))
W,H=1620,2160
raw=subprocess.run(['ffmpeg','-v','error','-ss','9.6','-i',C['clip'],'-frames:v','60','-pix_fmt','rgb48le','-f','rawvideo','-'],capture_output=True).stdout
med=(np.median(np.frombuffer(raw,'<u2').reshape(-1,H,W,3)[::5],axis=0)/65535).astype(np.float32)
# the sky is smooth: let it flood from the top edge
im8=(np.clip(cv2.GaussianBlur(med,(0,0),1.2),0,1)*255).astype(np.uint8); fl=np.zeros((H+2,W+2),np.uint8)
for x in range(20,W,100): cv2.floodFill(im8.copy(),fl,(x,20),0,(2,2,2),(2,2,2),flags=4|(255<<8)|cv2.FLOODFILL_MASK_ONLY)
raw=fl[1:-1,1:-1]
def nblur(img,w,s):
    k=cv2.GaussianBlur(w,(0,0),s); return cv2.GaussianBlur(img*w[...,None],(0,0),s)/(k[...,None]+1e-6)
def matte(inside, img, reach=7, s=9):
    """alpha of `inside` (rough mask) from the colours on both sides of its edge"""
    a=(inside>0.5).astype(np.uint8); k=np.ones((2*reach+1,2*reach+1),np.uint8)
    sure=cv2.erode(a,k).astype(np.float32); out=1-cv2.dilate(a,k).astype(np.float32)
    F=nblur(img,sure,s); B=nblur(img,out,s)
    d=F-B; al=((img-B)*d).sum(2)/((d*d).sum(2)+1e-5)
    al=np.clip((al-0.08)/0.84,0,1); al[sure>0]=1; al[out>0]=0
    return al
sky=(raw>0).astype(np.float32); sky=cv2.morphologyEx(sky,cv2.MORPH_CLOSE,np.ones((5,5),np.uint8)); sky=cv2.dilate(sky,np.ones((3,3),np.uint8))
m=matte(sky,med)*cv2.dilate(sky,np.ones((5,5),np.uint8)); m[:1100]=1; m[1450:]=0
cv2.imwrite('sky.png',(m*65535).astype(np.uint16))
P=[(0,470),(38,452),(70,436),(92,398),(112,366),(140,356),(172,334),(204,318),(226,330),(240,335),(256,304),(270,286),(300,262),(332,226),(342,212),(350,220),(384,192),(411,182),(428,192),(446,238),(460,238),(492,262),(516,284),(542,278),(572,292),(600,336),(636,362),(650,386),(676,392),(698,386),(710,400),(742,398),(776,388),(810,372),(810,700),(0,700)]
pts=np.array([(x*2,(y+400)*2) for x,y in P],np.int32)
n=np.zeros((H,W),np.uint8); cv2.fillPoly(n,[pts],255); n[2200:]=255
big=np.ones((23,23),np.uint8); band=cv2.dilate(n,big)-cv2.erode(n,big)
gc=np.where(n>0,cv2.GC_FGD,cv2.GC_BGD).astype(np.uint8)
gc[(band>0)&(n>0)]=cv2.GC_PR_FGD; gc[(band>0)&(n==0)]=cv2.GC_PR_BGD; gc[m>0.5]=cv2.GC_BGD
im=(np.clip(med[...,::-1],0,1)*255).astype(np.uint8)
y0,y1=1100,1800; sub=gc[y0:y1].copy()
cv2.grabCut(im[y0:y1],sub,None,np.zeros((1,65)),np.zeros((1,65)),5,cv2.GC_INIT_WITH_MASK)
N=(n>0).astype(np.float32); N[y0:y1]=((sub==1)|(sub==3)).astype(np.float32)
# a corner of the far range the cut took for the near one, left of the summit
cut=np.array([(225,296),(262,281),(298,271),(329,261),(336,235),(343,205),(372,188),(300,175),(195,230)],float)/2.4+[205,1390]
cv2.fillPoly(N,[np.round(cut).astype(np.int32)],0.0)
N=cv2.medianBlur((N*255).astype(np.uint8),7).astype(np.float32)/255
N=cv2.GaussianBlur(N,(0,0),1.1)*(1-m)
cv2.imwrite('near.png',(N*65535).astype(np.uint16))
