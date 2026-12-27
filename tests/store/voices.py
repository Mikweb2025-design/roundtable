"""The table of "Voices around you", seen from straight above: gold where the loudness changes.
blender -b --factory-startup -P tests/store/voices.py -- <dir> <samples>     The picture reaches from -1.04 to 1.04 of the table."""
import bpy, math, os, sys
from mathutils import Vector
src = open(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'places.py')).read(); exec(src[:src.index('\nSCENES = ')]); samples = int(samples)
bpy.ops.wm.read_factory_settings(use_empty=True); s = S(); s.render.engine = 'CYCLES'; s.cycles.samples = samples; s.cycles.use_denoising = True
try: p = bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type = 'METAL'; p.get_devices(); [setattr(d, 'use', d.type == 'METAL') for d in p.devices]; s.cycles.device = 'GPU'
except Exception: pass
s.world = D.worlds.new('w'); s.world.use_nodes = True; next(q for q in s.world.node_tree.nodes if q.type == 'BACKGROUND').inputs[0].default_value = (.030, .032, .050, 1)
brass = mat('brass', (.86, .56, .21), .22, 1.); dark = mat('dark', (.060, .024, .011), .24, kind='n', scale=20, second=(.026, .010, .005), clear=.7)
def veneer(name, c, turn):
	"""Oak whose grain runs along the slice, with fine pores."""
	m = D.materials.new(name); m.use_nodes = True; n, l = m.node_tree.nodes, m.node_tree.links; b = next(x for x in n if x.type == 'BSDF_PRINCIPLED'); b.inputs['Roughness'].default_value = .27; b.inputs['Coat Weight'].default_value = .7; b.inputs['Coat Roughness'].default_value = .06
	co = n.new('ShaderNodeTexCoord'); r = n.new('ShaderNodeMapping'); r.inputs['Rotation'].default_value = (0, 0, -turn); xyz = n.new('ShaderNodeSeparateXYZ'); up = n.new('ShaderNodeCombineXYZ'); l.new(co.outputs['Object'], xyz.inputs[0]); l.new(xyz.outputs[0], up.inputs[0]); l.new(xyz.outputs[2], up.inputs[1]); l.new(up.outputs[0], r.inputs[0]); outs = []
	for sc, det, dis in (((1.3, 15, 1), 5, 1.1), ((5, 150, 1), 3, .2)):
		q = n.new('ShaderNodeMapping'); q.inputs['Scale'].default_value = sc; q.inputs['Location'].default_value = (turn * 7.7, turn * 3.1, 0); l.new(r.outputs[0], q.inputs[0]); t = n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value = 1; t.inputs['Detail'].default_value = det; t.inputs['Distortion'].default_value = dis; l.new(q.outputs[0], t.inputs['Vector']); outs.append(t.outputs[0])
	mx = n.new('ShaderNodeMath'); mx.operation = 'MULTIPLY_ADD'; mx.inputs[1].default_value = .42; l.new(outs[1], mx.inputs[0]); hf = n.new('ShaderNodeMath'); hf.operation = 'MULTIPLY'; hf.inputs[1].default_value = .62; l.new(outs[0], hf.inputs[0]); l.new(hf.outputs[0], mx.inputs[2])
	ra = n.new('ShaderNodeValToRGB'); e = ra.color_ramp.elements; e[0].position = .36; e[0].color = (*[k * .34 for k in c], 1); e[1].position = .66; e[1].color = (*c, 1); l.new(mx.outputs[0], ra.inputs[0]); l.new(ra.outputs[0], b.inputs['Base Color'])
	bp = n.new('ShaderNodeBump'); bp.inputs['Strength'].default_value = .10; bp.inputs['Distance'].default_value = .004; l.new(mx.outputs[0], bp.inputs['Height']); l.new(bp.outputs[0], b.inputs['Normal']); return m
def slab(points, m, z, h=.004): return flat(points, m, thick=h, at=(0, 0, z), rot=(-math.pi / 2, 0, 0))
def slice_(r0, r1, a0, a1, m, z=0): arc = [a0 + (a1 - a0) * k / 14 for k in range(15)]; return slab([(r1 * math.cos(a), r1 * math.sin(a)) for a in arc] + [(r0 * math.cos(a), r0 * math.sin(a)) for a in arc[::-1]], m, z)
cyl(0, 0, -.05, 1.0, .046, dark, sides=200); ring(0, 0, -.012, .982, .020, dark)
N = 12
for i in range(N): # an outer and an inner star of oak, light beside dark
	a = i * 2 * math.pi / N; w = math.pi / N
	slice_(.612, .888, a - w, a + w, veneer('o%d' % i, [(.42, .200, .078), (.27, .115, .044)][i % 2], -a)); slice_(.282, .588, a - w, a + w, veneer('i%d' % i, [(.24, .100, .038), (.38, .180, .070)][i % 2], -a))
	for r0, r1 in ((.612, .888), (.282, .588)): m = (r0 + r1) / 2; box(m * math.cos(a + w), m * math.sin(a + w), .0005, r1 - r0, .0042, .003, brass, 0, rot=(0, 0, a + w))
cyl(0, 0, -.004, .27, .006, mat('heart', (.030, .012, .010), .16, clear=1.), sides=128)
for R, r in ((.600, .0125), (.900, .0065), (.963, .0045), (.270, .0065), (.200, .0022)): ring(0, 0, .0015, R, r, brass)
for i in range(12): # the rose in the middle
	a = i * math.pi / 6; ring(.115 * math.cos(a), .115 * math.sin(a), .002, .075, .0020, brass)
for i in range(24): a = (i + .5) * math.pi / 12; ball(.931 * math.cos(a), .931 * math.sin(a), .001, .0065, brass, (1, 1, .6))
area(-1.6, 1.9, 2.1, 1.6, 1.0, 62, (1, .80, .56), (0, 0, 0)); area(1.9, -1.0, 1.9, .5, 2.2, 20, (.50, .64, 1), (0, 0, 0)); area(0, 0, 1.2, .5, .5, 4, (1, .66, .34), (0, 0, 0))
for o in D.objects:
	if o.type == 'LIGHT' and o.data.size < .6 and o.data.size_y < .6: o.visible_glossy = False
c = D.cameras.new('c'); c.type = 'ORTHO'; c.ortho_scale = 2.08; o = D.objects.new('c', c); s.collection.objects.link(o); o.location = (0, 0, 3); s.camera = o
s.render.resolution_x = s.render.resolution_y = 1200; s.view_settings.view_transform = 'AgX'; s.view_settings.exposure = -.15
try: s.view_settings.look = 'AgX - Medium High Contrast'
except TypeError: pass
s.render.image_settings.file_format = 'PNG'; s.render.filepath = out + '/voices.png'; bpy.ops.render.render(write_still=True); print('DONE')
