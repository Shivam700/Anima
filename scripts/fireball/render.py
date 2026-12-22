"""Renders the simulated fire in Blender, one picture per frame, into fr/. Red = flame, green = smoke.
usage: render.py part parts   (0 1 for everything; 0 2 and 1 2 side by side to share the work)"""
import bpy,sys,os,glob,numpy as np,time
sys.path+=[os.path.dirname(p) for p in glob.glob(sys.prefix+'/lib/python*/site-packages/bpy/*/python/lib/python*/site-packages/openvdb*')]
import openvdb as vdb
part,parts=int(sys.argv[1]),int(sys.argv[2])
JOBS=[('hold',i) for i in list(range(0,60))+list(range(68,80))]+[('fly',i) for i in range(24,54)]+[('burst',i) for i in range(3,21)]
CROP=dict(hold=(1.8,.98),fly=(1.8,.98),burst=(1.9,.95))  # ortho size, centre height
os.makedirs('vdb',exist_ok=True);os.makedirs('fr',exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene; sc.render.engine='CYCLES'; cy=sc.cycles
cy.samples=8; cy.volume_biased=True; cy.use_denoising=False; cy.volume_bounces=0; cy.max_bounces=0; sc.render.threads_mode='FIXED'; sc.render.threads=2
sc.render.resolution_x=sc.render.resolution_y=320; sc.view_settings.view_transform='Raw'
sc.render.image_settings.file_format='OPEN_EXR'; sc.render.image_settings.color_mode='RGB'; sc.render.use_persistent_data=True
cam=bpy.data.objects.new('c',bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera=cam
cam.data.type='ORTHO'; cam.rotation_euler=(np.pi/2,0,0)
mat=bpy.data.materials.new('fire'); mat.use_nodes=True; nt=mat.node_tree; nt.nodes.clear()
O=nt.nodes.new('ShaderNodeOutputMaterial'); E=nt.nodes.new('ShaderNodeEmission'); A=nt.nodes.new('ShaderNodeCombineColor')
for i,n in enumerate(('flame','smoke')):
    a=nt.nodes.new('ShaderNodeAttribute'); a.attribute_name=n; nt.links.new(a.outputs['Fac'],A.inputs[i])
nt.links.new(A.outputs[0],E.inputs[0]); nt.links.new(E.outputs[0],O.inputs['Volume'])
t0=time.time()
for k,i in JOBS[part::parts]:
    d=np.load(f'{k}/{i:03d}.npz'); T=d['T'].astype('f4'); h=2.0/T.shape[0]
    p=os.path.abspath(f'vdb/{k}{i:03d}.vdb'); gs=[]
    # Real flames glow in thin sheets, where hot gas meets cold: that is where the heat changes
    # fastest. The hot inside adds a softer body, or the fire would look hollow.
    sheets=np.sqrt(sum(g*g for g in np.gradient(T,h)))*np.clip(T*2,0,1)
    flame=.4*sheets+1.5*np.clip(T-.25,0,1)**1.5
    for n,a in (('flame',flame),('smoke',d['S'].astype('f4'))):
        g=vdb.FloatGrid(); g.name=n; g.copyFromArray(a,tolerance=1e-3)
        g.transform=vdb.createLinearTransform(voxelSize=h); g.transform.postTranslate((-1+h/2,-1+h/2,h/2)); g.gridClass=vdb.GridClass.FOG_VOLUME; gs.append(g)
    vdb.write(p,grids=gs)
    v=bpy.data.volumes.new('v'); v.filepath=p; v.materials.append(mat); v.render.space='WORLD'; v.render.step_size=h
    o=bpy.data.objects.new('v',v); sc.collection.objects.link(o)
    cam.data.ortho_scale,z=CROP[k]; cam.location=(0,-3,z)
    sc.render.filepath=os.path.abspath(f'fr/{k}{i:03d}.exr'); bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(o); bpy.data.volumes.remove(v)
print('done',time.time()-t0)
