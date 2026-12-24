/* Catálogo: única fuente de precios, nombres y datos de etiqueta para el carrito, el asistente y "Ver más".
   Para cambiar un precio, edítalo aquí y en los textos del HTML.
   label = solo lo que se lee en la etiqueta del frasco (ver fotos assets/p-<key>-back.webp). */
window.RHEA_CATALOG = [
  { key: 'zinc', color: '#6EC1F5', tone: '#0A4C78', name: 'Zinc',               detail: '15 mg · 90 cápsulas',     price: 6820, img: 'assets/p-zinc-front.webp', back: 'assets/p-zinc-back.webp', words: ['zinc'],
    label: { ingredients: 'Zinc, Vitamina D3, Inulina, Bifidobacterium animalis 4 billones, Lactobacillus casei 10 billones, Lactobacillus lactis 4 billones.', net: '367 mg por cápsula', portion: '1 cápsula (443 mg)', servings: 90, perPortion: 'Zinc 15 mg (100% DDR) y Vitamina D 4 µg (80% DDR)' } },
  { key: 'e', color: '#D8E75C', tone: '#4F5C0B',    name: 'Vitamina E',         detail: '400 UI · 60 cápsulas',    price: 5220, img: 'assets/p-e-front.webp',    back: 'assets/p-e-back.webp',    words: ['vitamina e', 'vit e', 'tocoferol'],
    label: { ingredients: 'Vitamina E, Almidón.', net: '350 mg por cápsula', portion: '1 cápsula (426 mg)', servings: 60 } },
  { key: 'd3', color: '#F7CB43', tone: '#6E5000',   name: 'Vitamina D3',        detail: '800 UI · 60 cápsulas',    price: 5090, img: 'assets/p-d3-front.webp',   back: 'assets/p-d3-back.webp',   words: ['vitamina d', 'd3', 'vit d'],
    label: { ingredients: 'Vitamina D3, Excipiente (800 UI por cápsula).', net: '283 mg por cápsula', portion: '1 cápsula (359 mg)', servings: 60 } },
  { key: 'p', color: '#F2A2B2', tone: '#7A2646',    name: 'Citrato de potasio', detail: '60 cápsulas',             price: 5240, img: 'assets/p-p-front.webp',    back: 'assets/p-p-back.webp',    words: ['citrato', 'potasio'],
    label: { ingredients: 'Citrato de potasio.', net: '670 mg por cápsula', portion: '1 cápsula (770 mg)', servings: 60 } },
  { key: 'b', color: '#63D6B2', tone: '#0A5B47',    name: 'Complejo B',         detail: 'B-complex · 60 cápsulas', price: 5290, img: 'assets/p-b-front.webp',    back: 'assets/p-b-back.webp',    words: ['complejo b', 'b complex', 'b-complex', 'complex', 'vitamina b'],
    label: { ingredients: 'Vitamina B1, B2, B3, B5, B6, B9, B12, Biotina, Almidón.', net: '300 mg por cápsula', portion: '1 cápsula (376 mg)', servings: 60 } }
];
