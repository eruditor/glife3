var fs_ExtractRGBA = ``;

var CalcFragmentShaderSource = `
  precision highp float;
  precision highp int;

  uniform `+field_Sampler+` u_fieldtexture;
  uniform highp uint u_nturn;
  uniform float u_dt;
  uniform float u_chemistry;

  in vec2 v_texcoord;
  out `+field_Vec4P+` glFragColor[`+FD+`];

  ivec3 tex3coord;
  ivec3 fieldSize;

  ivec2 Wrap(ivec2 p) {
    ivec2 size = fieldSize.xy;
    if(p.x<0) p.x += size.x;
    else if(p.x>=size.x) p.x -= size.x;
    if(p.y<0) p.y += size.y;
    else if(p.y>=size.y) p.y -= size.y;
    return p;
  }

  vec4 CellAt(ivec2 offset) {
    return texelFetch(
      u_fieldtexture,
      ivec3(Wrap(tex3coord.xy+offset),0),
      0
    );
  }

  bool Occupied(vec4 cell) {
    return cell.r>=1.;
  }

  float ParticleColor(vec4 cell) {
    return 2.*floor((cell.r+1.)*.5);
  }

  vec2 ParticleOffset(vec4 cell) {
    return vec2(cell.r-ParticleColor(cell),cell.g);
  }

  int CellKey(ivec2 offset) {
    ivec2 p = Wrap(tex3coord.xy+offset);
    return p.y*fieldSize.x+p.x;
  }

  vec2 Step(vec2 velocity) {
    // Movement happens every second GPU pass, hence 2*u_dt.
    // Less than half a cell prevents tunnelling.
    return clamp(2.*u_dt*velocity,vec2(-.24),vec2(.24));
  }

  bool Collision(
    ivec2 first,
    vec4 a,
    ivec2 second,
    vec4 b,
    out int axes
  ) {
    axes = 0;

    vec2 distance =
      vec2(second-first)+ParticleOffset(b)-ParticleOffset(a);
    vec2 future = distance+Step(b.ba)-Step(a.ba);
    if(abs(future.x)>=1. || abs(future.y)>=1.) return false;

    if(abs(distance.x)>=1.) axes += 1;
    if(abs(distance.y)>=1.) axes += 2;
    return axes>0;
  }

  float Affinity(float a, float b) {
    float low = min(a,b);
    float high = max(a,b);
    if(low==2. && high==2.) return .55;  // H-H
    if(low==2. && high==4.) return 1.;   // H-O
    if(low==4. && high==4.) return .70;  // O-O
    if(low==4. && high==6.) return 1.2;  // O-C
    return 0.;
  }

  vec2 ChemicalImpulse(
    ivec2 first,
    vec4 a,
    ivec2 second,
    vec4 b
  ) {
    float affinity = Affinity(
      ParticleColor(a),
      ParticleColor(b)
    );
    if(affinity==0.) return vec2(0);

    vec2 distance =
      vec2(second-first)+ParticleOffset(b)-ParticleOffset(a);
    float radius = length(distance);
    if(radius<=1. || radius>=1.8) return vec2(0);

    vec2 normal = distance/radius;
    float radialVelocity = dot(b.ba-a.ba,normal);
    // Soft well toward a slightly open contact distance.
    // Strong radial damping dissipates the fall into the well so a slow
    // approach becomes a capture instead of a hard-core slingshot.
    float envelope = (1.8-radius)/.8;
    float spring = .25*(radius-1.05);
    float damping = 2.5*radialVelocity;
    float impulse = 2.*u_dt*u_chemistry*affinity*envelope
      *(spring+damping);
    return impulse*normal;
  }

  ivec2 ChosenPartner(
    ivec2 base,
    vec4 self,
    out int chosenAxis,
    out vec2 chemicalImpulse
  ) {
    ivec2 chosen = ivec2(99);
    int ownKey = CellKey(base);
    int bestKey = fieldSize.x*fieldSize.y;
    chosenAxis = 0;
    chemicalImpulse = vec2(0);

    for(int iy=-2; iy<=2; iy++) {
      for(int ix=-2; ix<=2; ix++) {
        if(ix==0 && iy==0) continue;
        ivec2 other = base+ivec2(ix,iy);
        ivec2 otherCoord = Wrap(tex3coord.xy+other);
        int otherKey = otherCoord.y*fieldSize.x+otherCoord.x;
        if(otherKey==ownKey) continue;
        vec4 otherCell = texelFetch(
          u_fieldtexture,
          ivec3(otherCoord,0),
          0
        );
        if(!Occupied(otherCell)) continue;
        chemicalImpulse += ChemicalImpulse(
          base,
          self,
          other,
          otherCell
        );
        int axes;
        if(!Collision(base,self,other,otherCell,axes)) continue;
        if(otherKey>=bestKey) continue;
        bestKey = otherKey;
        chosen = ivec2(ix,iy);
        chosenAxis = axes;
      }
    }
    return chosen;
  }

  vec2 CollisionVelocity(ivec2 base) {
    vec4 self = CellAt(base);
    vec2 velocity = self.ba;
    int axes;
    vec2 chemicalImpulse;
    ivec2 partner = ChosenPartner(
      base,
      self,
      axes,
      chemicalImpulse
    );
    if(axes==0) return velocity+chemicalImpulse;

    vec4 partnerCell = CellAt(base+partner);
    int reverseAxes;
    vec2 unusedImpulse;
    ivec2 reverse = ChosenPartner(
      base+partner,
      partnerCell,
      reverseAxes,
      unusedImpulse
    );
    if(
      reverseAxes==axes &&
      all(equal(partner+reverse,ivec2(0)))
    ) {
      vec2 otherVelocity = partnerCell.ba;
      if(axes%2==1) velocity.x = otherVelocity.x;
      if(axes>=2) velocity.y = otherVelocity.y;
    }

    return velocity+chemicalImpulse;
  }

  bool SafeProposal(
    ivec2 base,
    vec4 self,
    out ivec2 oldBlocker,
    out bool hasOldBlocker
  ) {
    vec2 proposedOffset = ParticleOffset(self)+Step(self.ba);
    oldBlocker = ivec2(0);
    hasOldBlocker = false;

    for(int iy=-2; iy<=2; iy++) {
      for(int ix=-2; ix<=2; ix++) {
        if(ix==0 && iy==0) continue;
        ivec2 other = base+ivec2(ix,iy);
        vec4 cell = CellAt(other);
        if(!Occupied(cell)) continue;
        vec2 currentDistance =
          vec2(ix,iy)+ParticleOffset(cell)-proposedOffset;
        if(
          abs(currentDistance.x)<1. &&
          abs(currentDistance.y)<1.
        ) {
          if(hasOldBlocker) return false;
          oldBlocker = ivec2(ix,iy);
          hasOldBlocker = true;
        }

        vec2 proposedDistance = currentDistance+Step(cell.ba);
        if(
          abs(proposedDistance.x)<1. &&
          abs(proposedDistance.y)<1.
        ) return false;
      }
    }
    return true;
  }

  bool MayMove(ivec2 base, vec4 self) {
    ivec2 blocker;
    bool hasBlocker;
    if(!SafeProposal(
      base,
      self,
      blocker,
      hasBlocker
    )) return false;
    if(!hasBlocker) return true;

    vec4 blockerCell = CellAt(base+blocker);
    ivec2 reverseBlocker;
    bool hasReverseBlocker;
    if(!SafeProposal(
      base+blocker,
      blockerCell,
      reverseBlocker,
      hasReverseBlocker
    )) return false;
    if(!hasReverseBlocker) return false;
    return all(equal(blocker+reverseBlocker,ivec2(0)));
  }

  vec4 AdvancedParticle(ivec2 base, out ivec2 shift) {
    vec4 cell = CellAt(base);
    shift = ivec2(0);
    if(!Occupied(cell)) return vec4(0);

    float colorType = ParticleColor(cell);
    vec2 offset = ParticleOffset(cell);
    vec2 velocity = cell.ba;
    vec2 proposed = offset+Step(velocity);
    if(MayMove(base,cell)) {
      shift = ivec2(floor(proposed+.5));
      offset = proposed-vec2(shift);
    }
    return vec4(colorType+offset.x,offset.y,velocity);
  }

  void main() {
    fieldSize = textureSize(u_fieldtexture,0);
    tex3coord = ivec3(v_texcoord,0);
    vec4 result = vec4(0);

    if(u_nturn%2u==0u) {
      vec4 cell = CellAt(ivec2(0));
      if(Occupied(cell)) {
        result = vec4(
          ParticleColor(cell)+ParticleOffset(cell).x,
          ParticleOffset(cell).y,
          CollisionVelocity(ivec2(0))
        );
      }
    }
    else {
      for(int iy=-1; iy<=1; iy++) {
        for(int ix=-1; ix<=1; ix++) {
          ivec2 source = ivec2(ix,iy);
          ivec2 shift;
          vec4 particle = AdvancedParticle(source,shift);
          if(
            Occupied(particle) &&
            all(equal(source+shift,ivec2(0)))
          ) {
            result = particle;
          }
        }
      }
    }

    for(int layer=0; layer<`+FD+`; layer++) {
      vec4 layerResult = layer==0 ? result : vec4(0);
      `+fs_Prepare2Return('layerResult')+`
    }
  }
`;

var CalcProgram = createProgram4Frag(
  gl,
  CalcFragmentShaderSource,
  [
    "a_position", "u_fieldtexture", "u_nturn",
    "u_dt", "u_chemistry"
  ]
);
