//! TENDR: lets the app draw a part of the window with the GPU itself (`Window::paint_custom`).
//! This knows nothing of what is drawn; it lends the device, and says where and when.

use gpui::{DevicePixels, PaintSurface, ScaledPixels, Scene, Size};
use std::rc::Rc;

/// What `paint_custom` takes here: `Rc::new(CustomPass(...))`.
pub struct CustomPass(pub Rc<dyn CustomDraw>);

pub trait CustomDraw {
    /// Before the window's own pass: the place to draw into textures of one's own. `size` is that
    /// of the place in the window, `format` the window's.
    fn prepare(&self, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, size: [u32; 2], format: wgpu::TextureFormat);
    /// In the window's pass, with the viewport and scissors on the place. The pass has a Depth32Float
    /// attachment: compare with Greater and never write, so what is painted later stays on top.
    fn draw(&self, pass: &mut wgpu::RenderPass<'_>);
}

fn custom(surface: &PaintSurface) -> Option<&dyn CustomDraw> {
    surface.custom.as_ref()?.downcast_ref::<CustomPass>().map(|pass| &*pass.0)
}

pub(crate) fn prepare(scene: &Scene, device: &wgpu::Device, queue: &wgpu::Queue, encoder: &mut wgpu::CommandEncoder, format: wgpu::TextureFormat) {
    for surface in &scene.surfaces {
        let size = [surface.bounds.size.width.0 as u32, surface.bounds.size.height.0 as u32];
        if let Some(custom) = custom(surface) && size[0] > 0 && size[1] > 0 {
            custom.prepare(device, queue, encoder, size, format);
        }
    }
}

pub(crate) fn draw(surfaces: &[PaintSurface], pass: &mut wgpu::RenderPass<'_>, target: Size<DevicePixels>, depth: f32) {
    let (width, height) = (target.width.0 as f32, target.height.0 as f32);
    for surface in surfaces {
        let Some(custom) = custom(surface) else { continue };
        let (at, size) = (surface.bounds.origin, surface.bounds.size);
        let clip = surface.bounds.intersect(&surface.content_mask.bounds);
        let within = |v: ScaledPixels, most: f32| v.0.clamp(0., most) as u32;
        let (left, top) = (within(clip.left(), width), within(clip.top(), height));
        let (right, bottom) = (within(clip.right(), width), within(clip.bottom(), height));
        if right <= left || bottom <= top || size.width.0 < 1. || size.height.0 < 1. {
            continue;
        }
        pass.set_viewport(at.x.0, at.y.0, size.width.0, size.height.0, depth, depth);
        pass.set_scissor_rect(left, top, right - left, bottom - top);
        custom.draw(pass);
    }
    pass.set_scissor_rect(0, 0, width as u32, height as u32);
}
