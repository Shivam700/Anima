"""A small 3D fire simulation: hot gas that rises, swirls and burns away. Saves heat (T) and smoke (S)
for each frame. usage: simulate.py hold|fly|burst GRID OUTDIR   (GRID 128 for the shipped fire)

hold: lights, burns as a ball and goes out. fly: the same in a strong wind, for the trail. burst: the
explosion. Per clip: z, r = where the ball is and its radius; buoy = how fast flames rise; cool = how
fast they die (higher = shorter flames); turb, vort = how wild; off = the frame the fuel stops."""
import sys, os, time, numpy as np, numba as nb, scipy.fft as sf
from numba import njit, prange
nb.set_num_threads(int(os.environ.get('NT','2')))
kind,N,out=sys.argv[1],int(sys.argv[2]),sys.argv[3]
os.makedirs(out,exist_ok=True)
C=dict(
 hold =dict(frames=88,L=2.0,H=2.0,z=.62,r=.36,buoy=7.5,cool=5.2,wind=0.,div=2.2,turb=5.,vort=.45,off=70),
 fly  =dict(frames=60,L=2.0,H=2.0,z=.45,r=.30,buoy=1.0,cool=7.0,wind=3.2,div=2.5,turb=9.,vort=.5,off=999),
 burst=dict(frames=26,L=2.0,H=2.0,z=.9,r=.27,buoy=3.0,cool=2.0,wind=0.,div=60.,turb=9.,vort=.7,off=4))[kind]
fps=24; sub=2; dt=1/fps/sub
h=C['L']/N; nz=int(round(C['H']/h)); S=(N,N,nz)
x=((np.arange(N)+.5)*h-C['L']/2).astype('f4'); z=((np.arange(nz)+.5)*h).astype('f4')
X,Y,Z=np.meshgrid(x,x,z,indexing='ij')
rng=np.random.default_rng(7)
kx=2*np.pi*np.fft.fftfreq(N,h).astype('f4'); kz=2*np.pi*np.fft.rfftfreq(nz,h).astype('f4')
KX,KY,KZ=np.meshgrid(kx,kx,kz,indexing='ij'); K2=KX**2+KY**2+KZ**2; K2[0,0,0]=1
@njit(parallel=True,fastmath=True)
def adv(f,u,v,w,dt,h):
    a,b,c=f.shape; o=np.empty_like(f); s=dt/h
    for i in prange(a):
        for j in range(b):
            for k in range(c):
                # midpoint back-trace
                px=min(max(i-s*u[i,j,k]*.5,0.),a-1.001);py=min(max(j-s*v[i,j,k]*.5,0.),b-1.001);pz=min(max(k-s*w[i,j,k]*.5,0.),c-1.001)
                i0=int(px+.5);j0=int(py+.5);k0=int(pz+.5)
                px=min(max(i-s*u[i0,j0,k0],0.),a-1.001);py=min(max(j-s*v[i0,j0,k0],0.),b-1.001);pz=min(max(k-s*w[i0,j0,k0],0.),c-1.001)
                i0=int(px);j0=int(py);k0=int(pz);fx=px-i0;fy=py-j0;fz=pz-k0
                r=0.
                for di in (0,1):
                    wx=fx if di else 1-fx
                    for dj in (0,1):
                        wy=fy if dj else 1-fy
                        r+=wx*wy*(f[i0+di,j0+dj,k0]*(1-fz)+f[i0+di,j0+dj,k0+1]*fz)
                o[i,j,k]=r
    return o
def mac(f,u,v,w):
    a=adv(f,u,v,w,dt,h); b=adv(a,u,v,w,-dt,h); r=a+.5*(f-b)
    return np.clip(r,0,1.05) if f.min()>=0 else r
def project(u,v,w,div):
    U,V,W=[sf.rfftn(q,workers=2) for q in (u,v,w)]
    D=1j*(KX*U+KY*V+KZ*W)-sf.rfftn(div,workers=2); P=-D/K2
    return [sf.irfftn(q-1j*k*P,s=S,workers=2).astype('f4') for q,k in ((U,KX),(V,KY),(W,KZ))]
def noise(k0,seed):  # band-limited random field with unit deviation
    r=np.random.default_rng(seed); F=sf.rfftn(r.standard_normal(S,dtype='f4'),workers=2)*np.exp(-((np.sqrt(K2)-k0)/(k0*.45))**2)
    n=sf.irfftn(F,s=S,workers=2).astype('f4'); return n/n.std()
A=[noise(16,1),noise(16,2)]; Bn=[[noise(13,10+i),noise(24,20+i)] for i in range(3)]
u=np.zeros(S,'f4');v=u.copy();w=u.copy();T=u.copy();sm=u.copy()
edge=lambda q,L:np.clip(np.minimum(q-0,L-q)/.12,0,1)
damp=(edge(X+C['L']/2,C['L'])*edge(Y+C['L']/2,C['L'])*edge(Z,C['H'])).astype('f4'); vd=.6+.4*damp
R=np.sqrt(X**2+Y**2+(Z-C['z'])**2)
grad=lambda q:np.gradient(q,h)
t0=time.time()
for fr in range(C['frames']):
    for s in range(sub):
        t=(fr+s/sub)/fps
        g=1.
        if kind=='hold': g=np.clip(t*fps/12,.12,1); g*=np.clip(1-(fr-C['off'])/6,0,1)
        if kind=='burst': g=1. if fr<C['off'] else 0.
        r=C['r']*(g if kind=='hold' else 1)
        # patchy, churning source
        sh=int(t*1.3/h); ns=np.roll(A[0],sh,2)*np.cos(t*5)+np.roll(A[1],-sh,0)*np.sin(t*5)
        src=np.clip((r-R+.055*ns)/.05,0,1)*(1. if g>.02 else 0.)
        T=np.maximum(T,src*np.clip(.92+.12*ns,.55,1)); 
        w+=dt*C['buoy']*T
        c,sn=np.cos(t*7),np.sin(t*7); am=dt*C['turb']*np.minimum(1,T*3)
        for q,b in zip((u,v,w),Bn): q+=am*(b[0]*c+b[1]*sn)
        if C['vort']:
            uy,uz=np.gradient(u,h,axis=(1,2));vx,vz=np.gradient(v,h,axis=(0,2));wx,wy=np.gradient(w,h,axis=(0,1))
            ox,oy,oz=wy-vz,uz-wx,vx-uy; m=np.sqrt(ox*ox+oy*oy+oz*oz); gx,gy,gz=grad(m); l=np.sqrt(gx*gx+gy*gy+gz*gz)+1e-3
            e=dt*C['vort']*h*8*np.minimum(1,T*4+sm)
            u+=e*(gy*oz-gz*oy)/l; v+=e*(gz*ox-gx*oz)/l; w+=e*(gx*oy-gy*ox)/l
        u*=vd;v*=vd;w*=vd
        u,v,w=project(u,v,w,C['div']*src*(1 if kind!='burst' else (1.0 if fr<3 else .2)))
        W=w+C['wind']
        T=mac(T,u,v,W); sm=mac(sm,u,v,W)
        burn=C['cool']*(.35+1.1*(1-T))*dt
        T0=T; T=np.maximum(0,T-burn*(.25+T*.9))*damp**.25
        sm=np.maximum(0,sm+(T0-T)*.35*(T<.45)-dt*(.35+.6*sm))*damp**.25
        u,v,w=adv(u,u,v,W,dt,h),adv(v,u,v,W,dt,h),adv(w,u,v,W,dt,h)
    np.savez(f'{out}/{fr:03d}.npz',T=T.astype('f2'),S=sm.astype('f2'))
print(kind,'done',time.time()-t0)
