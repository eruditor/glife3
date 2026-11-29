var fs_Color4Cell = `
  vec4 Color4Cell(vec4 cell, int layer) {
    if(layer!=0 || cell.r<1.) return vec4(0.,0.,0.,1.);
    float colorType = 2.*floor((cell.r+1.)*.5);
    if(colorType<3.) return vec4(0.,1.,1.,1.);
    if(colorType<5.) return vec4(1.,0.,1.,1.);
    return vec4(1.,1.,0.,1.);
  }
`;

fs_Show = function(baseZoom) {
  return `
    if(
      layer==0 &&
      tex2coord.x>=0 && tex2coord.y>=0 &&
      tex2coord.x<fieldSize.x && tex2coord.y<fieldSize.y
    ) {
      vec2 world = v_texcoord/u_surface.z-u_surface.xy;
      float pixelsPerCell = `+baseZoom+`.*u_surface.z;
      vec2 halfPixel = vec2(.5/pixelsPerCell);
      vec2 pixelMin = world-halfPixel;
      vec2 pixelMax = world+halfPixel;
      float pixelArea = 4.*halfPixel.x*halfPixel.y;
      vec3 mixedColor = vec3(0);

      for(int iy=-1; iy<=1; iy++) {
        for(int ix=-1; ix<=1; ix++) {
          ivec2 owner = tex2coord+ivec2(ix,iy);
          vec4 particle = texelFetch(
            u_fieldtexture,
            ModuloTorus(ivec3(owner,0),fieldSize),
            0
          );
          if(particle.r<1.) continue;

          float colorType = 2.*floor((particle.r+1.)*.5);
          vec2 center = vec2(owner)+vec2(.5)
            +vec2(particle.r-colorType,particle.g);
          vec2 overlap = max(
            min(pixelMax,center+vec2(.5))
              -max(pixelMin,center-vec2(.5)),
            vec2(0)
          );
          float coverage = overlap.x*overlap.y/pixelArea;
          vec3 pigment = colorType<3.
            ? vec3(0,1,1)
            : (colorType<5. ? vec3(1,0,1) : vec3(1,1,0));
          mixedColor += coverage*pigment;
        }
      }
      color = vec4(clamp(mixedColor,0.,1.),1.);

      if(pixelsPerCell>=6.) {
        vec2 gridDistance = min(fract(world),1.-fract(world));
        if(min(gridDistance.x,gridDistance.y)<.65/pixelsPerCell) {
          color.rgb = mix(color.rgb,vec3(.3),.55);
        }
      }
    }
  `;
}
