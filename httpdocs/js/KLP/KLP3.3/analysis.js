statLegend =
    "<span style='background:rgb(240,240,240)'>&nbsp;</span> particles &nbsp; "
  + "<span style='background:rgb(250,80,80)  '>&nbsp;</span> Px + " + KLPPhysics.momentumGraphOffsetX + " &nbsp; "
  + "<span style='background:rgb(80,250,80)'  >&nbsp;</span> Py + " + KLPPhysics.momentumGraphOffsetY + " &nbsp; "
  + "<span style='background:rgb(80,120,250)' >&nbsp;</span> energy ×1000 &nbsp; "
  + "<span style='background:rgb(0,220,220)'  >&nbsp;</span> cyan &nbsp; "
  + "<span style='background:rgb(220,0,220)'  >&nbsp;</span> magenta &nbsp; "
  + "<span style='background:rgb(250,220,60)' >&nbsp;</span> yellow";

var klpMass = 0, klpPx = 0, klpPy = 0;
var klpEnergy = 0, klpCyan = 0, klpMagenta = 0, klpYellow = 0;

function StatBeforeCells() {
  klpMass = 0;  klpPx = 0;  klpPy = 0;
  klpEnergy = 0;  klpCyan = 0;  klpMagenta = 0;  klpYellow = 0;
}

function StatAccumulateCell(x, y, z) {
  if(z!=0) return;
  var cell = GetCell(x, y, 0);
  if(cell.r<1) return;
  var colorType = 2*Math.floor((cell.r+1)/2);
  klpMass ++;
  klpPx += cell.b;
  klpPy += cell.a;
  klpEnergy += 0.5*(cell.b*cell.b+cell.a*cell.a);
  if(FD>=2) {
    var aux = GetCell(x, y, 1);
    klpEnergy += aux.r;
  }
  if(colorType==2) klpCyan ++;
  if(colorType==4) klpMagenta ++;
  if(colorType==6) klpYellow ++;
  StatMarkLive(x, y, 0);
}

function StatAfterCells() {
  graphnums[graphstep][0][0] = klpMass;
  graphnums[graphstep][0][1] = klpPx;
  graphnums[graphstep][0][2] = klpPy;
  graphnums[graphstep][0][3] = klpEnergy;
  graphnums[graphstep][0][4] = klpCyan;
  graphnums[graphstep][0][5] = klpMagenta;
  graphnums[graphstep][0][6] = klpYellow;
}

function StatGraphLayers() { return 1; }
function StatGraphSeries() { return 7; }

function StatPrepareGraphValue(z, v, val) {
  if(v==1) val += KLPPhysics.momentumGraphOffsetX;
  if(v==2) val += KLPPhysics.momentumGraphOffsetY;
  if(v==3) val *= 1000;
  return val<0 ? -val : val;
}

function StatGraphColor(z, v) {
  if(v==4) return {r:0,g:220,b:220};
  if(v==5) return {r:220,g:0,b:220};
  if(v==6) return {r:250,g:220,b:60};
  return Color4Cell(z, v);
}

function StatSkipCommon() { return true; }
