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

  vec4 CellAt(ivec2 offset, int layer) {
    return texelFetch(
      u_fieldtexture,
      ivec3(Wrap(tex3coord.xy+offset),layer),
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

  // C=2→1 (H), C=4→2 (O), C=6→4 (C).
  float ValenceOf(float colorType) {
    return exp2(.5*colorType-1.);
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

  // Capacity is how many strictly closer chemical neighbors a particle
  // may keep. A pair bonds only while both still have a free slot.
  // Otherwise both sides push the pair out of the well, so the sign matches.
  vec2 ChemicalImpulse(
    ivec2 first,
    vec4 a,
    vec4 auxA,
    ivec2 second,
    vec4 b,
    vec4 auxB,
    float closerA,
    float closerB,
    out float bondEnergyDelta
  ) {
    bondEnergyDelta = 0.;
    float colorA = ParticleColor(a);
    float colorB = ParticleColor(b);
    float affinity = Affinity(colorA,colorB);
    vec2 distance =
      vec2(second-first)+ParticleOffset(b)-ParticleOffset(a);
    float radius = length(distance);
    if(radius<=1. || radius>=1.8) return vec2(0);

    vec2 normal = distance/radius;
    float radialVelocity = dot(b.ba-a.ba,normal);
    bool bonded = affinity>0.
      && closerA<ValenceOf(colorA)
      && closerB<ValenceOf(colorB);
    float gain = 2.*u_dt*u_chemistry;

    if(!bonded) {
      float spring = 2.*(radius-1.8);
      float damping = radialVelocity;
      return gain*(spring+damping)*normal;
    }

    float envelope = (1.8-radius)/.8;
    float depth = 1.+.5*min(auxA.r,auxB.r);
    float spring = .25*(radius-1.05);
    float damping = 2.5*radialVelocity;
    gain *= affinity*envelope*depth;
    float dampMag = gain*damping;
    bondEnergyDelta = .5*max(0.,-dampMag*radialVelocity);
    if(radius>1.05 && radialVelocity>0.)
      bondEnergyDelta -= .5*max(0.,gain*spring*radialVelocity);
    return gain*(spring+damping)*normal;
  }

  ivec2 ChosenPartner(
    ivec2 base,
    vec4 self,
    vec4 auxSelf,
    bool withChemistry,
    out int chosenAxis,
    out vec2 chemicalImpulse,
    out float bondEnergyDelta
  ) {
    ivec2 chosen = ivec2(99);
    int ownKey = CellKey(base);
    int bestKey = fieldSize.x*fieldSize.y;
    chosenAxis = 0;
    chemicalImpulse = vec2(0);
    bondEnergyDelta = 0.;

    ivec2 bondOff[12];
    vec4 bondCell[12];
    vec4 bondAux[12];
    float bondRadius[12];
    float bondAffinity[12];
    int bondCount = 0;
    float colorSelf = ParticleColor(self);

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

        int axes;
        if(Collision(base,self,other,otherCell,axes)) {
          if(otherKey<bestKey) {
            bestKey = otherKey;
            chosen = ivec2(ix,iy);
            chosenAxis = axes;
          }
        }

        if(!withChemistry) continue;
        vec2 distance =
          vec2(other-base)+ParticleOffset(otherCell)-ParticleOffset(self);
        float radius = length(distance);
        if(radius<=1. || radius>=1.8) continue;
        int slot = bondCount;
        if(bondCount>=12) {
          int far = 0;
          for(int k=1; k<12; k++) {
            if(bondRadius[k]>bondRadius[far]) far = k;
          }
          if(radius>=bondRadius[far]) continue;
          slot = far;
        }
        else bondCount ++;
        bondOff[slot] = other;
        bondCell[slot] = otherCell;
        bondAux[slot] = `+(FD>=2 ? `texelFetch(
          u_fieldtexture,
          ivec3(otherCoord,1),
          0
        )` : `vec4(0)`)+`;
        bondRadius[slot] = radius;
        bondAffinity[slot] = Affinity(
          colorSelf,
          ParticleColor(otherCell)
        );
      }
    }

    for(int i=0; i<12; i++) {
      if(i>=bondCount) break;
      float closerSelf = 0.;
      float closerOther = 0.;
      for(int j=0; j<12; j++) {
        if(j>=bondCount || j==i) continue;
        if(bondAffinity[j]<=0.) continue;
        if(bondRadius[j]<bondRadius[i]) closerSelf += 1.;
      }
      ivec2 otherBase = bondOff[i];
      vec4 otherCell = bondCell[i];
      float colorOther = ParticleColor(otherCell);
      for(int oy=-2; oy<=2; oy++) {
        for(int ox=-2; ox<=2; ox++) {
          if(ox==0 && oy==0) continue;
          ivec2 third = otherBase+ivec2(ox,oy);
          if(all(equal(third,base))) continue;
          vec4 thirdCell = CellAt(third,0);
          if(!Occupied(thirdCell)) continue;
          if(Affinity(colorOther,ParticleColor(thirdCell))==0.) continue;
          vec2 thirdDistance =
            vec2(ox,oy)+ParticleOffset(thirdCell)
            -ParticleOffset(otherCell);
          float thirdRadius = length(thirdDistance);
          if(thirdRadius<=1. || thirdRadius>=1.8) continue;
          if(thirdRadius<bondRadius[i]) closerOther += 1.;
        }
      }
      float dBond;
      chemicalImpulse += ChemicalImpulse(
        base,
        self,
        auxSelf,
        bondOff[i],
        bondCell[i],
        bondAux[i],
        closerSelf,
        closerOther,
        dBond
      );
      bondEnergyDelta += dBond;
    }
    return chosen;
  }

  vec2 CollisionVelocity(
    ivec2 base,
    out float bondEnergyDelta
  ) {
    vec4 self = CellAt(base,0);
    vec4 auxSelf = `+(FD>=2 ? `CellAt(base,1)` : `vec4(0)`)+`;
    vec2 velocity = self.ba;
    int axes;
    vec2 chemicalImpulse;
    ivec2 partner = ChosenPartner(
      base,
      self,
      auxSelf,
      true,
      axes,
      chemicalImpulse,
      bondEnergyDelta
    );
    if(axes==0) return velocity+chemicalImpulse;

    vec4 partnerCell = CellAt(base+partner,0);
    int reverseAxes;
    vec2 unusedImpulse;
    float unusedBond;
    ivec2 reverse = ChosenPartner(
      base+partner,
      partnerCell,
      vec4(0),
      false,
      reverseAxes,
      unusedImpulse,
      unusedBond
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
        vec4 cell = CellAt(other,0);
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

    vec4 blockerCell = CellAt(base+blocker,0);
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

  vec4 AdvancedParticle(
    ivec2 base,
    out ivec2 shift,
    out vec4 aux
  ) {
    vec4 cell = CellAt(base,0);
    aux = `+(FD>=2 ? `CellAt(base,1)` : `vec4(0)`)+`;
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
    vec4 auxResult = vec4(0);

    if(u_nturn%2u==0u) {
      vec4 cell = CellAt(ivec2(0),0);
      if(Occupied(cell)) {
        float bondEnergyDelta;
        vec2 velocity = CollisionVelocity(
          ivec2(0),
          bondEnergyDelta
        );
        float colorType = ParticleColor(cell);
        result = vec4(
          colorType+ParticleOffset(cell).x,
          ParticleOffset(cell).y,
          velocity
        );
        `+(FD>=2 ? `
        auxResult = CellAt(ivec2(0),1);
        auxResult.r = clamp(
          auxResult.r+bondEnergyDelta,
          0.,
          ValenceOf(colorType)
        );
        ` : ``)+`
      }
    }
    else {
      for(int iy=-1; iy<=1; iy++) {
        for(int ix=-1; ix<=1; ix++) {
          ivec2 source = ivec2(ix,iy);
          ivec2 shift;
          vec4 aux;
          vec4 particle = AdvancedParticle(source,shift,aux);
          if(
            Occupied(particle) &&
            all(equal(source+shift,ivec2(0)))
          ) {
            result = particle;
            auxResult = aux;
          }
        }
      }
    }

    for(int layer=0; layer<`+FD+`; layer++) {
      vec4 layerResult = layer==0
        ? result
        : (layer==1 ? auxResult : vec4(0));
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
