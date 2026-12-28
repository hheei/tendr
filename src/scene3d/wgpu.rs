//! Linux: the scene on GPUI's wgpu device.

use super::{Frame, Shape};
use gpui_wgpu::{custom_pass::{CustomDraw, CustomPass}, wgpu::{self, util::DeviceExt as _}};
use std::{any::Any, cell::RefCell, rc::Rc};

const COLOR: wgpu::TextureFormat = wgpu::TextureFormat::Bgra8Unorm;
const DEPTH: wgpu::TextureFormat = wgpu::TextureFormat::Depth32Float;

struct Pipelines {
    device: wgpu::Device,
    format: wgpu::TextureFormat,
    balls: wgpu::RenderPipeline,
    rods: wgpu::RenderPipeline,
    picture: wgpu::RenderPipeline,
}

thread_local!(static PIPELINES: RefCell<Option<Rc<Pipelines>>> = const { RefCell::new(None) });

impl Pipelines {
    fn of(device: &wgpu::Device, format: wgpu::TextureFormat) -> Rc<Self> {
        PIPELINES.with_borrow_mut(|known| match known {
            Some(known) if known.device == *device && known.format == format => known.clone(),
            _ => known.insert(Rc::new(Self::new(device, format))).clone(),
        })
    }

    fn new(device: &wgpu::Device, format: wgpu::TextureFormat) -> Self {
        let module = device.create_shader_module(wgpu::ShaderModuleDescriptor { label: Some("scene3d"), source: wgpu::ShaderSource::Wgsl(include_str!("scene.wgsl").into()) });
        let pipeline = |name: &str, format, samples, compare, blend| device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some(name),
            layout: None,
            vertex: wgpu::VertexState { module: &module, entry_point: Some(&format!("{name}_vertex")), compilation_options: Default::default(), buffers: &[] },
            primitive: wgpu::PrimitiveState { topology: wgpu::PrimitiveTopology::TriangleStrip, ..Default::default() },
            depth_stencil: Some(wgpu::DepthStencilState { format: DEPTH, depth_write_enabled: Some(samples > 1), depth_compare: Some(compare), stencil: Default::default(), bias: Default::default() }),
            multisample: wgpu::MultisampleState { count: samples, ..Default::default() },
            fragment: Some(wgpu::FragmentState {
                module: &module,
                entry_point: Some(&format!("{name}_fragment")),
                compilation_options: Default::default(),
                targets: &[Some(wgpu::ColorTargetState { format, blend, write_mask: wgpu::ColorWrites::ALL })],
            }),
            multiview_mask: None,
            cache: None,
        });
        Self {
            device: device.clone(),
            format,
            balls: pipeline("ball", COLOR, 4, wgpu::CompareFunction::Less, None),
            rods: pipeline("rod", COLOR, 4, wgpu::CompareFunction::Less, None),
            picture: pipeline("picture", format, 1, wgpu::CompareFunction::Greater, Some(wgpu::BlendState::PREMULTIPLIED_ALPHA_BLENDING)),
        }
    }
}

struct Target {
    size: [u32; 2],
    smooth: wgpu::TextureView,
    depth: wgpu::TextureView,
    picture: wgpu::TextureView,
    group: wgpu::BindGroup,
}

struct Buffers {
    shape: Rc<Shape>,
    view: wgpu::Buffer,
    balls: Option<wgpu::BindGroup>,
    rods: Option<wgpu::BindGroup>,
}

#[derive(Default)]
pub struct Gpu(RefCell<Kept>);

#[derive(Default)]
struct Kept {
    pipelines: Option<Rc<Pipelines>>,
    target: Option<Target>,
    buffers: Option<Buffers>,
    /// What the picture shows.
    drawn: Option<Frame>,
}

struct Pass(Rc<Gpu>, Frame);

pub fn pass(gpu: &Rc<Gpu>, frame: Frame) -> Rc<dyn Any> {
    Rc::new(CustomPass(Rc::new(Pass(gpu.clone(), frame))))
}

impl CustomDraw for Pass {
    fn prepare(&self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, size: [u32; 2], format: wgpu::TextureFormat) {
        let (mut kept, frame) = (self.0.0.borrow_mut(), &self.1);
        let kept = &mut *kept;
        let pipelines = Pipelines::of(device, format);
        if !kept.pipelines.as_ref().is_some_and(|known| Rc::ptr_eq(known, &pipelines)) {
            *kept = Kept { pipelines: Some(pipelines.clone()), ..Default::default() };
        }
        if kept.target.as_ref().is_none_or(|target| target.size != size) {
            kept.target = Some(target(device, &pipelines, size));
            kept.drawn = None;
        }
        if kept.buffers.as_ref().is_none_or(|buffers| !Rc::ptr_eq(&buffers.shape, &frame.shape)) {
            kept.buffers = Some(buffers(device, &pipelines, &frame.shape));
        }
        if kept.drawn.as_ref() == Some(frame) {
            return;
        }
        let (Some(target), Some(buffers)) = (&kept.target, &kept.buffers) else { return };
        queue.write_buffer(&buffers.view, 0, bytemuck::bytes_of(&frame.view));
        let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
            label: Some("scene3d"),
            color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                view: &target.smooth,
                resolve_target: Some(&target.picture),
                ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Discard },
                depth_slice: None,
            })],
            depth_stencil_attachment: Some(wgpu::RenderPassDepthStencilAttachment {
                view: &target.depth,
                depth_ops: Some(wgpu::Operations { load: wgpu::LoadOp::Clear(1.), store: wgpu::StoreOp::Discard }),
                stencil_ops: None,
            }),
            ..Default::default()
        });
        for (pipeline, group, count) in [(&pipelines.balls, &buffers.balls, frame.shape.balls.len()), (&pipelines.rods, &buffers.rods, frame.shape.rods.len())] {
            let Some(group) = group else { continue };
            pass.set_pipeline(pipeline);
            pass.set_bind_group(0, group, &[]);
            pass.draw(0..4, 0..count as u32);
        }
        drop(pass);
        kept.drawn = Some(frame.clone());
    }

    fn draw(&self, pass: &mut wgpu::RenderPass<'_>) {
        let kept = self.0.0.borrow();
        let (Some(pipelines), Some(target)) = (&kept.pipelines, &kept.target) else { return };
        pass.set_pipeline(&pipelines.picture);
        pass.set_bind_group(0, &target.group, &[]);
        pass.draw(0..4, 0..1);
    }
}

fn target(device: &wgpu::Device, pipelines: &Pipelines, size: [u32; 2]) -> Target {
    let texture = |format, samples, usage| device.create_texture(&wgpu::TextureDescriptor {
        label: Some("scene3d"),
        size: wgpu::Extent3d { width: size[0], height: size[1], depth_or_array_layers: 1 },
        mip_level_count: 1,
        sample_count: samples,
        dimension: wgpu::TextureDimension::D2,
        format,
        usage: usage | wgpu::TextureUsages::RENDER_ATTACHMENT,
        view_formats: &[],
    }).create_view(&Default::default());
    let picture = texture(COLOR, 1, wgpu::TextureUsages::TEXTURE_BINDING);
    let group = device.create_bind_group(&wgpu::BindGroupDescriptor {
        label: None,
        layout: &pipelines.picture.get_bind_group_layout(0),
        entries: &[wgpu::BindGroupEntry { binding: 3, resource: wgpu::BindingResource::TextureView(&picture) }],
    });
    let none = wgpu::TextureUsages::empty();
    Target { size, smooth: texture(COLOR, 4, none), depth: texture(DEPTH, 4, none), picture, group }
}

fn buffers(device: &wgpu::Device, pipelines: &Pipelines, shape: &Rc<Shape>) -> Buffers {
    let view = device.create_buffer(&wgpu::BufferDescriptor {
        label: Some("scene3d view"),
        size: size_of::<super::View>() as u64,
        usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
        mapped_at_creation: false,
    });
    let group = |pipeline: &wgpu::RenderPipeline, binding, contents: &[u8]| (!contents.is_empty()).then(|| {
        let data = device.create_buffer_init(&wgpu::util::BufferInitDescriptor { label: Some("scene3d"), contents, usage: wgpu::BufferUsages::STORAGE });
        device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &pipeline.get_bind_group_layout(0),
            entries: &[wgpu::BindGroupEntry { binding: 0, resource: view.as_entire_binding() }, wgpu::BindGroupEntry { binding, resource: data.as_entire_binding() }],
        })
    });
    let balls = group(&pipelines.balls, 1, bytemuck::cast_slice(&shape.balls));
    let rods = group(&pipelines.rods, 2, bytemuck::cast_slice(&shape.rods));
    Buffers { shape: shape.clone(), view, balls, rods }
}
