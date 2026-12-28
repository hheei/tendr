//! macOS: the scene on GPUI's Metal device. The shader is scene.wgsl, made into Metal's by build.rs.

use super::{Frame, Shape};
use gpui_apple::custom_pass::{CustomDraw, CustomPass};
use objc2::{rc::Retained, runtime::ProtocolObject};
use objc2_foundation::NSString;
use objc2_metal::*;
use std::{any::Any, cell::RefCell, ptr::NonNull, rc::Rc};

type Device = ProtocolObject<dyn MTLDevice>;
type Pipeline = Retained<ProtocolObject<dyn MTLRenderPipelineState>>;
type Texture = Retained<ProtocolObject<dyn MTLTexture>>;
type Buffer = Retained<ProtocolObject<dyn MTLBuffer>>;

const COLOR: MTLPixelFormat = MTLPixelFormat::BGRA8Unorm;
const DEPTH: MTLPixelFormat = MTLPixelFormat::Depth32Float;
// Where build.rs puts the shader's bindings.
const VIEW: usize = 2;
const BALLS: usize = 3;
const RODS: usize = 4;
const PICTURE: usize = 5;

struct Pipelines {
    balls: Pipeline,
    rods: Pipeline,
    picture: Pipeline,
    nearer: Retained<ProtocolObject<dyn MTLDepthStencilState>>,
}

thread_local!(static PIPELINES: RefCell<Option<Rc<Pipelines>>> = const { RefCell::new(None) });

impl Pipelines {
    /// GPUI has one device for all windows.
    fn of(device: &Device) -> Option<Rc<Self>> {
        PIPELINES.with_borrow_mut(|known| {
            if known.is_none() {
                match Self::new(device) {
                    Ok(new) => *known = Some(Rc::new(new)),
                    Err(error) => tracing::error!("scene3d: {error}"),
                }
            }
            known.clone()
        })
    }

    fn new(device: &Device) -> Result<Self, String> {
        let source = NSString::from_str(include_str!(concat!(env!("OUT_DIR"), "/scene.metal")));
        let library = device.newLibraryWithSource_options_error(&source, None).map_err(|e| e.to_string())?;
        let pipeline = |name: &str, samples: usize| {
            let function = |part: &str| library.newFunctionWithName(&NSString::from_str(&format!("{name}_{part}")));
            let descriptor = MTLRenderPipelineDescriptor::new();
            descriptor.setVertexFunction(function("vertex").as_deref());
            descriptor.setFragmentFunction(function("fragment").as_deref());
            descriptor.setRasterSampleCount(samples);
            descriptor.setDepthAttachmentPixelFormat(DEPTH);
            // SAFETY: a pipeline has eight color attachments.
            let color = unsafe { descriptor.colorAttachments().objectAtIndexedSubscript(0) };
            color.setPixelFormat(COLOR);
            if samples == 1 { // the finished picture, its colors already times its alpha
                color.setBlendingEnabled(true);
                color.setDestinationRGBBlendFactor(MTLBlendFactor::OneMinusSourceAlpha);
                color.setDestinationAlphaBlendFactor(MTLBlendFactor::OneMinusSourceAlpha);
            }
            device.newRenderPipelineStateWithDescriptor_error(&descriptor).map_err(|e| e.to_string())
        };
        let nearer = MTLDepthStencilDescriptor::new();
        nearer.setDepthCompareFunction(MTLCompareFunction::Less);
        nearer.setDepthWriteEnabled(true);
        Ok(Self {
            balls: pipeline("ball", 4)?,
            rods: pipeline("rod", 4)?,
            picture: pipeline("picture", 1)?,
            nearer: device.newDepthStencilStateWithDescriptor(&nearer).ok_or("no depth state")?,
        })
    }
}

struct Target {
    size: [u32; 2],
    smooth: Texture,
    depth: Texture,
    picture: Texture,
}

struct Buffers {
    shape: Rc<Shape>,
    balls: Option<Buffer>,
    rods: Option<Buffer>,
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
    fn prepare(&self, device: &Device, commands: &ProtocolObject<dyn MTLCommandBuffer>, size: [u32; 2]) {
        let (mut kept, frame) = (self.0.0.borrow_mut(), &self.1);
        let kept = &mut *kept;
        if kept.pipelines.is_none() {
            kept.pipelines = Pipelines::of(device);
        }
        if kept.target.as_ref().is_none_or(|target| target.size != size) {
            kept.target = target(device, size);
            kept.drawn = None;
        }
        if kept.buffers.as_ref().is_none_or(|buffers| !Rc::ptr_eq(&buffers.shape, &frame.shape)) {
            kept.buffers = Some(Buffers {
                shape: frame.shape.clone(),
                balls: buffer(device, bytemuck::cast_slice(&frame.shape.balls)),
                rods: buffer(device, bytemuck::cast_slice(&frame.shape.rods)),
            });
        }
        if kept.drawn.as_ref() == Some(frame) {
            return;
        }
        let (Some(pipelines), Some(target), Some(buffers)) = (&kept.pipelines, &kept.target, &kept.buffers) else { return };
        let descriptor = MTLRenderPassDescriptor::new();
        // SAFETY: a pass has eight color attachments.
        let color = unsafe { descriptor.colorAttachments().objectAtIndexedSubscript(0) };
        color.setTexture(Some(&target.smooth));
        color.setResolveTexture(Some(&target.picture));
        color.setLoadAction(MTLLoadAction::Clear);
        color.setClearColor(MTLClearColor { red: 0., green: 0., blue: 0., alpha: 0. });
        color.setStoreAction(MTLStoreAction::MultisampleResolve);
        let depth = descriptor.depthAttachment();
        depth.setTexture(Some(&target.depth));
        depth.setLoadAction(MTLLoadAction::Clear);
        depth.setClearDepth(1.);
        depth.setStoreAction(MTLStoreAction::DontCare);
        let Some(encoder) = commands.renderCommandEncoderWithDescriptor(&descriptor) else { return };
        encoder.setDepthStencilState(Some(&pipelines.nearer));
        let view = NonNull::from(&frame.view).cast();
        // SAFETY: Metal copies the view, whose layout is the shader's.
        unsafe {
            encoder.setVertexBytes_length_atIndex(view, size_of::<super::View>(), VIEW);
            encoder.setFragmentBytes_length_atIndex(view, size_of::<super::View>(), VIEW);
        }
        for (pipeline, data, slot, count) in [(&pipelines.balls, &buffers.balls, BALLS, frame.shape.balls.len()), (&pipelines.rods, &buffers.rods, RODS, frame.shape.rods.len())] {
            let Some(data) = data else { continue };
            encoder.setRenderPipelineState(pipeline);
            // SAFETY: the buffer holds `count` of what the shader reads there.
            unsafe {
                encoder.setVertexBuffer_offset_atIndex(Some(data), 0, slot);
                encoder.drawPrimitives_vertexStart_vertexCount_instanceCount(MTLPrimitiveType::TriangleStrip, 0, 4, count);
            }
        }
        encoder.endEncoding();
        kept.drawn = Some(frame.clone());
    }

    fn draw(&self, encoder: &ProtocolObject<dyn MTLRenderCommandEncoder>) {
        let kept = self.0.0.borrow();
        let (Some(pipelines), Some(target)) = (&kept.pipelines, &kept.target) else { return };
        encoder.setRenderPipelineState(&pipelines.picture);
        // SAFETY: the texture is the one the shader reads; it needs no buffer.
        unsafe {
            encoder.setFragmentTexture_atIndex(Some(&target.picture), PICTURE);
            encoder.drawPrimitives_vertexStart_vertexCount(MTLPrimitiveType::TriangleStrip, 0, 4);
        }
    }
}

fn target(device: &Device, size: [u32; 2]) -> Option<Target> {
    let texture = |format, samples: usize, usage| {
        let descriptor = MTLTextureDescriptor::new();
        // SAFETY: the size is above zero and that of a part of the window.
        unsafe {
            descriptor.setWidth(size[0] as usize);
            descriptor.setHeight(size[1] as usize);
            descriptor.setSampleCount(samples);
        }
        if samples > 1 {
            descriptor.setTextureType(MTLTextureType::Type2DMultisample);
        }
        descriptor.setPixelFormat(format);
        descriptor.setUsage(MTLTextureUsage::RenderTarget | usage);
        // What only lasts for the pass needs no memory on Apple's own GPUs.
        let fleeting = samples > 1 && device.supportsFamily(MTLGPUFamily::Apple1);
        descriptor.setStorageMode(if fleeting { MTLStorageMode::Memoryless } else { MTLStorageMode::Private });
        device.newTextureWithDescriptor(&descriptor)
    };
    let none = MTLTextureUsage::empty();
    Some(Target { size, smooth: texture(COLOR, 4, none)?, depth: texture(DEPTH, 4, none)?, picture: texture(COLOR, 1, MTLTextureUsage::ShaderRead)? })
}

fn buffer(device: &Device, bytes: &[u8]) -> Option<Buffer> {
    let start = NonNull::from(bytes.first()?).cast();
    // SAFETY: Metal copies the bytes.
    unsafe { device.newBufferWithBytes_length_options(start, bytes.len(), MTLResourceOptions::StorageModeShared) }
}
