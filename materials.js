// The classic 16-color palette, plus finish presets.
export const PALETTE = [
  { name: 'White',   hex: '#ffffff' },
  { name: 'Silver',  hex: '#c0c0c0' },
  { name: 'Gray',    hex: '#808080' },
  { name: 'Black',   hex: '#000000' },
  { name: 'Red',     hex: '#ff0000' },
  { name: 'Maroon',  hex: '#800000' },
  { name: 'Yellow',  hex: '#ffff00' },
  { name: 'Olive',   hex: '#808000' },
  { name: 'Lime',    hex: '#00ff00' },
  { name: 'Green',   hex: '#008000' },
  { name: 'Aqua',    hex: '#00ffff' },
  { name: 'Teal',    hex: '#008080' },
  { name: 'Blue',    hex: '#0000ff' },
  { name: 'Navy',    hex: '#000080' },
  { name: 'Fuchsia', hex: '#ff00ff' },
  { name: 'Purple',  hex: '#800080' },
];

// Colors handed out to parts after a split, so pieces are easy to tell apart.
export const AUTO_COLORS = ['#c0c0c0', '#0000ff', '#ff0000', '#008000', '#ffff00', '#008080',
  '#800080', '#ff00ff', '#808000', '#00ffff', '#800000', '#000080', '#00ff00', '#808080'];

// `color` is the natural tone, applied only when a preset sets one.
export const MATERIALS = {
  'plastic-matte':  { label: 'Plastic, matte',        metalness: 0, roughness: 0.7,  opacity: 1 },
  'plastic-glossy': { label: 'Plastic, glossy',       metalness: 0, roughness: 0.25, clearcoat: 0.6, clearcoatRoughness: 0.15, opacity: 1 },
  'plastic-clear':  { label: 'Plastic, translucent',  metalness: 0, roughness: 0.35, opacity: 0.55 },
  'rubber':         { label: 'Rubber',                metalness: 0, roughness: 0.95, opacity: 1 },
  'steel':          { label: 'Steel',                 metalness: 1, roughness: 0.38, opacity: 1 },
  'aluminum':       { label: 'Aluminum, brushed',     metalness: 1, roughness: 0.5,  opacity: 1 },
  'chrome':         { label: 'Chrome',                metalness: 1, roughness: 0.06, opacity: 1 },
  'brass':          { label: 'Brass',                 metalness: 1, roughness: 0.3,  opacity: 1, color: '#c9a447' },
  'copper':         { label: 'Copper',                metalness: 1, roughness: 0.3,  opacity: 1, color: '#c06a3e' },
  'glass':          { label: 'Glass',                 metalness: 0, roughness: 0.04, clearcoat: 1, clearcoatRoughness: 0, opacity: 0.25 },
  'wood':           { label: 'Wood (matte finish)',   metalness: 0, roughness: 0.8,  opacity: 1, color: '#a0703c' },
};
