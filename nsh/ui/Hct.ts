// CAM16 in standard D65 viewing conditions. Fold the linear sRGB -> XYZ,
// cone response and illuminant adaptation matrices into one transform.
const backgroundY = (66 / 116) ** 3;
const lightnessPower = 0.69 * (1.48 + Math.sqrt(backgroundY));
const chromaFactor = (1.64 - 0.29 ** backgroundY) ** 0.73;
const whiteResponse = 29.980997194447337 / (0.725 / backgroundY ** 0.2);

function eccentricity(hue: number) {
  return (Math.cos(hue + 2) + 3.8) * 12500 / 13 * 0.725 / backgroundY ** 0.2;
}

function linear(byte: number) {
  const channel = byte / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

function adapt(value: number) {
  const power = value ** 0.42;
  return 400 * power / (27.13 + power);
}

export function appearance(hex: string) {
  const rgb = parseInt(hex.slice(1), 16);
  const red = linear(rgb >> 16);
  const green = linear((rgb >> 8) & 255);
  const blue = linear(rgb & 255);
  return cam16(red, green, blue);
}

function cam16(red: number, green: number, blue: number) {
  const r = adapt(0.1200833569 * red + 0.2389694492 * green + 0.0279574289 * blue);
  const g = adapt(0.0589108665 * red + 0.2978550257 * green + 0.0327066610 * blue);
  const b = adapt(0.0101466925 * red + 0.0536421436 * green + 0.3297940177 * blue);
  const x = r - g + (b - g) / 11;
  const y = (r + g - 2 * b) / 9;
  const hue = Math.atan2(y, x);
  const lightness = ((2 * r + g + b / 20) / whiteResponse) ** lightnessPower;
  const saturation = eccentricity(hue) * Math.hypot(x, y) / (r + g + 1.05 * b + 0.305);
  const chroma = chromaFactor * saturation ** 0.9 * Math.sqrt(lightness);
  return { hue, chroma };
}

function unadapt(value: number) {
  return Math.sign(value) * (27.13 * Math.abs(value) / (400 - Math.abs(value))) ** (1 / 0.42);
}

function encode(channel: number) {
  const value = channel <= 0.0031308 ? 12.92 * channel : 1.055 * channel ** (1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(1, value)) * 255).toString(16).padStart(2, "0");
}

export function tonal(hue: number, chroma: number) {
  const cosine = Math.cos(hue);
  const sine = Math.sin(hue);
  const scale = eccentricity(hue);
  const direction = (11 * cosine + 108 * sine) / 23;
  return (tone: number) => {
    if (tone <= 0) return "#000000";
    if (tone >= 100) return "#ffffff";
    const target = tone <= 8 ? tone / 903.296296 : ((tone + 16) / 116) ** 3;
    // Match CAM16 lightness to the relative luminance of the requested L*.
    let lightness = Math.sqrt(target) * 1.1;
    for (let iteration = 0; iteration < 5; iteration++) {
      const response = whiteResponse * lightness ** (1 / lightnessPower);
      const saturation = (chroma / chromaFactor / Math.sqrt(lightness)) ** (1 / 0.9);
      const radius = (response + 0.305) * saturation / (scale + direction * saturation);
      const x = radius * cosine;
      const y = radius * sine;
      const r = unadapt((460 * response + 451 * x + 288 * y) / 1403);
      const g = unadapt((460 * response - 891 * x - 261 * y) / 1403);
      const b = unadapt((460 * response - 220 * x - 6300 * y) / 1403);
      const red = 13.7321987096 * r - 11.0042511908 * g - 0.0727868109 * b;
      const green = -2.7181596908 * r + 5.5965804659 * g - 0.3246047483 * b;
      const blue = 0.0196228996 * r - 0.5717381454 * g + 3.0872331978 * b;
      if (Math.min(red, green, blue) < 0) break;
      const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
      if (iteration === 4 || Math.abs(luminance - target) < 0.00002) {
        if (Math.max(red, green, blue) > 1.0001) break;
        return "#" + encode(red) + encode(green) + encode(blue);
      }
      lightness *= (1 + target / luminance) / 2;
    }
    return gamutEdge(target, hue);
  };
}

// Outside sRGB, intersect the constant-luminance plane with the cube and
// bisect the edge bracketing this hue. Only the final 8-bit channels matter.
function gamutEdge(target: number, hue: number) {
  const weights = [0.2126, 0.7152, 0.0722];
  function angle(rgb: number[]) {
    return (cam16(rgb[0], rgb[1], rgb[2]).hue - hue + 4 * Math.PI) % (2 * Math.PI);
  }
  const vertices: number[][] = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const a of [0, 1]) {
      for (const b of [0, 1]) {
        const rgb = [a, b];
        rgb.splice(axis, 0, 0);
        rgb[axis] = (target - rgb[0] * weights[0] - rgb[1] * weights[1] - rgb[2] * weights[2]) / weights[axis];
        if (rgb[axis] >= 0 && rgb[axis] <= 1) vertices.push(rgb);
      }
    }
  }
  vertices.sort((a, b) => angle(a) - angle(b));
  let low = vertices[vertices.length - 1];
  let high = vertices[0];
  // Near white the available hue arc can be narrower than a half turn.
  if (angle(low) - angle(high) < Math.PI) return "#" + low.map(encode).join("");
  for (let i = 0; i < 22; i++) {
    const mid = low.map((channel, j) => (channel + high[j]) / 2);
    if (angle(mid) > Math.PI) low = mid;
    else high = mid;
  }
  return "#" + low.map(encode).join("");
}
