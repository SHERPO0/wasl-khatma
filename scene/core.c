// The per-pixel half of the scene engine (scene/engine.py calls it through ctypes). Pictures are 1080x1920, smooth maps a quarter of that.
//   gcc -O3 -march=native -ffast-math -shared -fPIC core.c -o core.so -lm
#include <math.h>
#include <stdint.h>
#include <stddef.h>
#define W 1080
#define H 1920
#define QW 270
#define QH 480
#define R restrict
static inline float cl(float x,float a,float b){return x<a?a:x>b?b:x;}
// one full-size row of a quarter-size map with `c` channels, bilinear
static void up(const float*R q,int c,int y,float*R o){
  float v=(y+.5f)*.25f-.5f; int a=(int)floorf(v); float t=v-a; int b=a+1; if(a<0)a=0; if(b>QH-1)b=QH-1; if(a>QH-1)a=QH-1;
  const float*A=q+(size_t)a*QW*c,*B=q+(size_t)b*QW*c; float r[QW*3];
  for(int i=0;i<QW*c;i++) r[i]=A[i]+(B[i]-A[i])*t;
  static const float w[4]={.625f,.875f,.125f,.375f}; // weight of the right neighbour for x%4
  for(int x=0;x<W;x++){int i=(x+2)/4-1,j=i+1; if(i<0)i=0; if(j>QW-1)j=QW-1; float k=w[x&3]; for(int z=0;z<c;z++) o[x*c+z]=r[i*c+z]+(r[j*c+z]-r[i*c+z])*k;}
}
#define LUTN 4095.f
/* the sky: one light field (0 night .. 1 the source itself), with the clouds' and the grain's detail in it, painted through the colour ramp.
   gives S (rgb) and lit_q = S under the sky mask, a quarter of the size, for the light that spills over the land */
void sky(const float*R field,const uint8_t*R mask,const uint8_t*R cloud,float cg,const float*R cloudk,const uint8_t*R stars,float sg,const float*R shade,float sh,const int8_t*R grain,int gst,float g0,float g1,
         const float*R lut,const float*R starc,float*R S,float*R lit){
  float f[W],s[W],ck[W]; for(int i=0;i<QW*QH*3;i++) lit[i]=0;
  for(int y=0;y<H;y++){
    up(field,1,y,f); up(shade,1,y,s); if(cloud) up(cloudk,1,y,ck);
    const int8_t*g=grain+(size_t)y*gst; const uint8_t*m=mask+(size_t)y*W; float*o=S+(size_t)y*W*3,*l=lit+(size_t)(y/4)*QW*3;
    if(cloud){const uint8_t*c=cloud+(size_t)y*W; for(int x=0;x<W;x++) f[x]+=cg*ck[x]*(c[x]*(1.f/255)-.5f);}
    for(int x=0;x<W;x++){float v=f[x]-sh*s[x]; float e=4*v*(1-v); f[x]=cl(v+g[x]*(1.f/32)*(g0+g1*cl(e,0,1)),0,1);}
    for(int x=0;x<W;x++){int i=(int)(f[x]*LUTN)*3; o[x*3]=lut[i]; o[x*3+1]=lut[i+1]; o[x*3+2]=lut[i+2];}
    if(stars){const uint8_t*t=stars+(size_t)y*W; for(int x=0;x<W;x++) if(t[x]){float k=t[x]*(1.f/255)*sg*cl(1.15f-1.55f*f[x],0,1)*(1-.62f*s[x]); for(int z=0;z<3;z++) o[x*3+z]=1-(1-o[x*3+z])*(1-cl(k*starc[z],0,1));}}
    for(int x=0;x<W;x++){float k=m[x]*(1.f/255/16); for(int z=0;z<3;z++) l[(x/4)*3+z]+=o[x*3+z]*k;}
  }
}
/* land, far ranges, water and mist over the sky. land: its own light (luma) through a tone-and-tint table; far: the shapes of the distant
   ranges in the colours of the sky they stand in; water: the footage's moving light through the same ramp; mist: drifts over the foot of the land */
void ground(const float*R S,const uint8_t*R sky,const uint16_t*R land,const float*R tone,const uint8_t*R far,const float*R field,const uint8_t*R water,const uint8_t*R sea,const float*R seaf,const float*R seak,
            const float*R wrap,const float*R mist,const float*R mistf,const float*R lut,float*R out,float thr,float*R hot){
  float f[W],w[W*3],m[W],mf[W],sk[W]; for(int i=0;i<QW*QH*3;i++) hot[i]=0;
  for(int y=0;y<H;y++){
    up(field,1,y,f); up(wrap,3,y,w); if(mist){up(mist,1,y,m); up(mistf,1,y,mf);} if(water) up(seak,1,y,sk);
    size_t q=(size_t)y*W; const float*s=S+q*3; float*o=out+q*3,*h=hot+(size_t)(y/4)*QW*3;
    for(int x=0;x<W;x++){
      float a=sky[q+x]*(1.f/255); int i=(land[q+x]>>6)*3; float g[3]={tone[i],tone[i+1],tone[i+2]};
      if(far&&far[q+x]){float k=far[q+x]*(1.f/255),l=land[q+x]*(1.f/65535)*1.15f; int j=(int)(cl(cl(f[x],0,1)*(.60f+.40f*l)-.02f,0,1)*LUTN)*3; float d=.42f+.6f*l; for(int z=0;z<3;z++) g[z]=g[z]*(1-k)+lut[j+z]*d*k;}
      if(water&&water[q+x]){float k=water[q+x]*(1.f/255); int j=(int)(cl(seaf[sea[q+x]]*sk[x],0,1)*LUTN)*3; for(int z=0;z<3;z++) g[z]=g[z]*(1-k)+lut[j+z]*k;}
      for(int z=0;z<3;z++) g[z]=1-(1-cl(g[z],0,1))*(1-cl(w[x*3+z],0,1));
      if(mist){int j=(int)(cl(mf[x],0,1)*LUTN)*3; float k=m[x]; for(int z=0;z<3;z++) g[z]=g[z]*(1-k)+lut[j+z]*k;}
      for(int z=0;z<3;z++){float v=s[x*3+z]*a+g[z]*(1-a); o[x*3+z]=v; h[(x/4)*3+z]+=(v>thr?v-thr:0)*(1.f/16);}
    }
  }
}
/* lens, lettering, film. ghost = every letter still unlit; lit / nib = letters the voice has reached / is on; glow_q = the light they give */
void finish(const float*R in,const float*R hal,const float*R glow,const float*R vig,const uint8_t*R all,const uint8_t*R lit,const uint8_t*R nib,float gh,const float*R ghc,const float*R c0,const float*R c1,float y0,float y1,float warm,
            const uint8_t*R lab,float la,const int8_t*R film,int fst,float fa,const int8_t*R dith,uint8_t*R out){
  float h[W*3],g[W*3];
  for(int y=0;y<H;y++){
    up(hal,3,y,h); up(glow,3,y,g); size_t q=(size_t)y*W; const float*p=in+q*3,*v=vig+q; const uint8_t*A=all+q,*L=lit+q,*N=nib+q,*B=lab+q; const int8_t*F=film+(size_t)y*fst,*D=dith+(size_t)y*fst; uint8_t*o=out+q*3;
    float k=cl((y-y0)/(y1-y0),0,1)*warm; float col[3]={c0[0]+(c1[0]-c0[0])*k,c0[1]+(c1[1]-c0[1])*k,c0[2]+(c1[2]-c0[2])*k};
    for(int x=0;x<W;x++){
      float c[3]; for(int z=0;z<3;z++) c[z]=(1-(1-cl(p[x*3+z],0,1))*(1-cl(h[x*3+z],0,1)))*v[x];
      for(int z=0;z<3;z++) c[z]=1-(1-c[z])*(1-cl(g[x*3+z],0,1));
      if(A[x]){float l=L[x]*(1.f/255),e=A[x]*(1.f/255)*gh-l,n=N[x]*(1.f/255)*.25f; if(e<0)e=0; for(int z=0;z<3;z++){c[z]=c[z]*(1-e)+ghc[z]*e; float t=col[z]+n; c[z]=c[z]*(1-l)+(t>1?1:t)*l;}}
      if(B[x]){float l=B[x]*(1.f/255)*la; for(int z=0;z<3;z++) c[z]=c[z]*(1-l)+c0[z]*l;}
      float Y=cl(.2126f*c[0]+.7152f*c[1]+.0722f*c[2],0,1),n=F[x]*(1.f/32)*fa*(.25f+.75f*sqrtf(Y)*(1.25f-Y)),d=D[x]*(.29f/32)+.5f;
      for(int z=0;z<3;z++){float t=(c[z]+n)*255+d; o[x*3+z]=t<0?0:t>255?255:(uint8_t)t;}
    }
  }
}
/* a mirror of the upper picture in still water below row yw: every row looks up the same distance above the line, moved by the ripples */
void mirror(float*R pic,const uint8_t*R water,int yw,const float*R rip,float amp,float dim,const float*R lutd){
  float r[W];
  for(int y=yw+1;y<H;y++){
    up(rip,1,y,r); int d=y-yw; float grow=.25f+d*(1.f/320); if(grow>1.6f)grow=1.6f; float*o=pic+(size_t)y*W*3; const uint8_t*w=water+(size_t)y*W; float fade=dim*(1-.35f*cl(d/700.f,0,1));
    for(int x=0;x<W;x++) if(w[x]){float k=w[x]*(1.f/255); int sy=yw-d+(int)(r[x]*amp*grow),sx=x+(int)(r[x]*amp*.18f*grow); if(sy<0)sy=0; if(sy>yw)sy=yw; if(sx<0)sx=0; if(sx>W-1)sx=W-1; const float*s=pic+((size_t)sy*W+sx)*3; for(int z=0;z<3;z++) o[x*3+z]=o[x*3+z]*(1-k)+(s[z]*fade)*k;}
  }
}
