import { InventoryItem, MenuCategory, OrderStation } from '../types/hotel';
import { getTodayISO } from './ethiopianCalendar';

export const STRICT_MENU_CATEGORIES: MenuCategory[] = [
  'Non-Fasting & Meat Dishes',
  'Butchery & Meat',
  'Fasting Dishes',
  'Beers',
  'Spirits & Wines',
  'Soft Drinks & Water',
  'Coffee Only',
];

/**
 * Maps legacy or arbitrary category names strictly into allowed menu categories.
 */
export function normalizeMenuCategory(
  rawCategory: string,
  name = '',
  station: OrderStation = 'kitchen'
): MenuCategory {
  const cat = `${rawCategory}`.trim().toLowerCase();
  const title = `${name}`.trim().toLowerCase();

  if (
    cat === 'beers' ||
    cat === 'beer' ||
    title.includes('beer') ||
    title.includes('ቢራ') ||
    title.includes('st. george') ||
    title.includes('castel') ||
    title.includes('habesha') ||
    title.includes('walia') ||
    title.includes('bedele') ||
    title.includes('dashen') ||
    title.includes('harar') ||
    title.includes('meta') ||
    title.includes('raya') ||
    title.includes('zebidar') ||
    title.includes('doppel') ||
    title.includes("sen'q") ||
    title.includes('heineken') ||
    title.includes('amber')
  ) {
    return 'Beers';
  }

  if (
    cat === 'spirits & wines' ||
    cat.includes('wine') ||
    cat.includes('spirit') ||
    title.includes('wine') ||
    title.includes('ወይን') ||
    title.includes('supermint') ||
    title.includes("baro's") ||
    title.includes('baros') ||
    title.includes('crystal') ||
    title.includes('ouzo') ||
    title.includes('ኡዞ') ||
    title.includes('brandy') ||
    title.includes('ብራንዲ') ||
    title.includes('cognac') ||
    title.includes('ኮኛክ') ||
    title.includes('areke') ||
    title.includes('አረቄ') ||
    title.includes('gin') ||
    title.includes('ጅን') ||
    title.includes('vodka') ||
    title.includes('gouder') ||
    title.includes('ጉደር') ||
    title.includes('awash') ||
    title.includes('አዋሽ') ||
    title.includes('kamilat') ||
    title.includes('ካሚላት') ||
    title.includes('acacia') ||
    title.includes('አካሲያ') ||
    title.includes('rift valley')
  ) {
    return 'Spirits & Wines';
  }

  if (
    station === 'jebena_buna' ||
    cat === 'coffee only' ||
    cat.includes('coffee') ||
    cat.includes('jebena') ||
    title.includes('coffee') ||
    title.includes('bunna') ||
    title.includes('buna') ||
    title.includes('ቡና')
  ) {
    return 'Coffee Only';
  }

  if (
    cat === 'soft drinks & water' ||
    cat.includes('soft') ||
    cat.includes('water') ||
    title.includes('water') ||
    title.includes('ውሃ') ||
    title.includes('ambo') ||
    title.includes('አምቦ') ||
    title.includes('coca') ||
    title.includes('coke') ||
    title.includes('ኮካ') ||
    title.includes('fanta') ||
    title.includes('sprite') ||
    title.includes('pepsi') ||
    title.includes('ፔፕሲ') ||
    title.includes('mirinda') ||
    title.includes('ሚሪንዳ') ||
    title.includes('7up') ||
    title.includes('mountain dew') ||
    title.includes('nova') ||
    title.includes('rc cola') ||
    title.includes('fiesta') ||
    title.includes('schweppes') ||
    title.includes('tonic') ||
    title.includes('soda') ||
    title.includes('ለስላሳ')
  ) {
    return 'Soft Drinks & Water';
  }

  if (cat === 'beer & spirits') {
    return 'Beers';
  }

  if (station === 'bar') {
    return 'Soft Drinks & Water';
  }

  // Butchery & Meat explicit check (Kurt, Raw Meat, Kitfo, Dulet, Shekla Tibs, Dereq Tibs)
  if (
    cat === 'butchery & meat' ||
    cat.includes('butcher') ||
    cat.includes('ሉካንዳ') ||
    cat.includes('ስጋ ቤት') ||
    title.includes('kurt') ||
    title.includes('tire siga') ||
    title.includes('ቁርጥ') ||
    title.includes('ጥሬ ስጋ') ||
    title.includes('kitfo') ||
    title.includes('ክትፎ') ||
    title.includes('dulet') ||
    title.includes('ዱለት')
  ) {
    return 'Butchery & Meat';
  }

  // Non-Fasting & Meat Dishes explicit check (check bozena / meat before shiro)
  if (
    cat === 'non-fasting & meat dishes' ||
    cat.includes('non-fasting') ||
    cat.includes('meat') ||
    cat.includes('ፍስክ') ||
    cat.includes('ስጋ') ||
    title.includes('bozena') ||
    title.includes('ቦዘና') ||
    title.includes('tibs') ||
    title.includes('ጥብስ') ||
    title.includes('fish') ||
    title.includes('tilapia') ||
    title.includes('አሳ') ||
    title.includes('chicken') ||
    title.includes('doro') ||
    title.includes('ዶሮ') ||
    title.includes('egg') ||
    title.includes('እንቁላል') ||
    title.includes('club sandwich') ||
    title.includes('ክለብ ሳንድዊች')
  ) {
    return 'Non-Fasting & Meat Dishes';
  }

  // Fasting Dishes check
  if (
    cat === 'fasting dishes' ||
    cat.includes('fasting') ||
    cat.includes('ፆም') ||
    cat.includes('ጾም') ||
    title.includes('fasting') ||
    title.includes('ፆም') ||
    title.includes('ጾም') ||
    title.includes('beyaynetu') ||
    title.includes('በያይነቱ') ||
    title.includes('shiro') ||
    title.includes('ሽሮ') ||
    title.includes('tegamino') ||
    title.includes('ተጋሚኖ') ||
    title.includes('misir') ||
    title.includes('ምስር') ||
    title.includes('kik') ||
    title.includes('ክክ') ||
    title.includes('gomen') ||
    title.includes('ጎመን') ||
    title.includes('pasta') ||
    title.includes('macaroni') ||
    title.includes('ፓስታ') ||
    title.includes('ማካሮኒ')
  ) {
    return 'Fasting Dishes';
  }

  return 'Non-Fasting & Meat Dishes';
}

/**
 * Strictly excludes Tea, Espresso, Macchiato, Coffee with Milk, plain Milk, Hot Chocolate, Juices,
 * and Room/Hall rentals from QR/POS menus (ONLY Jebena Buna is allowed for hot drinks).
 */
export function isExcludedMenuItem(
  name: string,
  amharicName = '',
  category = ''
): boolean {
  const en = `${name}`.trim().toLowerCase();
  const am = `${amharicName}`.trim().toLowerCase();
  const cat = `${category}`.trim().toLowerCase();
  const combined = `${en} ${am} ${cat}`;

  // Hall & guest room exclusions
  if (
    combined.includes('banquet') ||
    combined.includes('conference') ||
    combined.includes('meeting hall') ||
    combined.includes('guest room') ||
    combined.includes('bedding') ||
    combined.includes('mattress') ||
    combined.includes('አልጋ') ||
    combined.includes('ስብሰባ') ||
    combined.includes('የመኝታ')
  ) {
    return true;
  }

  // Hot drinks other than Jebena Buna (exclude Espresso, Macchiato, Cappuccino, Latte, Tea, Hot Chocolate, Milk)
  if (
    combined.includes('espresso') ||
    combined.includes('ኤስፕሬሶ') ||
    combined.includes('macchiato') ||
    combined.includes('ማኪያቶ') ||
    combined.includes('cappuccino') ||
    combined.includes('latte') ||
    combined.includes('coffee with milk') ||
    combined.includes('ቡና በወተት') ||
    /\btea\b/.test(combined) ||
    combined.includes('spiced tea') ||
    combined.includes('green tea') ||
    combined.includes('black tea') ||
    combined.includes('herbal tea') ||
    combined.includes('ሻይ') ||
    combined.includes('hot chocolate') ||
    combined.includes('chocolate drink') ||
    combined.includes('cocoa') ||
    combined.includes('ሆት ቸኮሌት') ||
    combined.includes('ቸኮሌት')
  ) {
    return true;
  }

  // Juice exclusions
  if (
    combined.includes('juice') ||
    combined.includes('spris') ||
    combined.includes('ጁስ') ||
    combined.includes('ስፕሪስ')
  ) {
    return true;
  }

  // Plain milk beverage exclusions
  if (
    en === 'milk' ||
    am === 'ወተት' ||
    combined.includes('milk only') ||
    combined.includes('plain milk') ||
    combined.includes('fresh milk') ||
    combined.includes('hot milk') ||
    combined.includes('warm milk') ||
    combined.includes('glass of milk') ||
    combined.includes('ትኩስ ወተት')
  ) {
    return true;
  }

  // Imported Whisky / Foreign Whisky exclusions
  if (
    combined.includes('whisky') ||
    combined.includes('whiskey') ||
    combined.includes('johnnie') ||
    combined.includes('chivas') ||
    combined.includes('jack daniel') ||
    combined.includes('jameson') ||
    combined.includes('ballantine') ||
    combined.includes('glenfiddich') ||
    combined.includes('scotch') ||
    combined.includes('bourbon') ||
    combined.includes('absolut') ||
    combined.includes('ውስኪ')
  ) {
    return true;
  }

  return false;
}

/**
 * RFC-4180 compliant CSV parser supporting quoted fields and escaped quotes ("").
 */
export function parseCSV(text: string): string[][] {
  const cleanText = text.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const next = cleanText[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ',') {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some((c) => c.length > 0)) rows.push(currentRow);
  }

  return rows;
}

/**
 * Splits "ቅዱስ ጊዮርጊስ (St. George)" into { amharicName, englishName }.
 */
function splitBilingualLabel(raw: string): { amharicName: string; name: string } {
  const match = raw.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
  if (match) {
    const amPart = match[1].trim();
    const enPart = match[2].trim();
    return {
      amharicName: amPart || raw,
      name: enPart || raw,
    };
  }
  return { amharicName: raw, name: raw };
}

/**
 * Excludes Hall Rentals, Hotel Beds/Rooms, Juices, and non-Jebena hot drinks (Tea, Espresso, Macchiato, Hot Chocolate).
 * Note: Butchery / Meat ingredients ARE included for Kitchen & Butchery Bonos.
 */
export function isExcludedCatalogItem(
  rawName: string,
  subCategory = '',
  locationOrDept = ''
): boolean {
  const combined = `${rawName} ${subCategory} ${locationOrDept}`.toLowerCase();
  if (
    combined.includes('banquet') ||
    combined.includes('conference') ||
    combined.includes('meeting hall') ||
    combined.includes('stage table') ||
    combined.includes('podium') ||
    combined.includes('projector') ||
    combined.includes('guest room') ||
    combined.includes('bedding') ||
    combined.includes('mattress') ||
    combined.includes('አልጋ') ||
    combined.includes('ስብሰባ') ||
    combined.includes('የመኝታ') ||
    // Beverage exclusions (No juice, no tea, no espresso, no macchiato, no hot chocolate — Jebena Buna only)
    combined.includes('juice') ||
    combined.includes('spris') ||
    combined.includes('ጁስ') ||
    combined.includes('ስፕሪስ') ||
    /\btea\b/.test(combined) ||
    combined.includes('ሻይ') ||
    combined.includes('espresso') ||
    combined.includes('ኤስፕሬሶ') ||
    combined.includes('macchiato') ||
    combined.includes('ማኪያቶ') ||
    combined.includes('hot chocolate') ||
    combined.includes('ቸኮሌት') ||
    combined.includes('cocoa') ||
    combined.includes('whisky') ||
    combined.includes('whiskey') ||
    combined.includes('johnnie') ||
    combined.includes('chivas') ||
    combined.includes('jack daniel') ||
    combined.includes('jameson') ||
    combined.includes('ballantine') ||
    combined.includes('glenfiddich') ||
    combined.includes('scotch') ||
    combined.includes('bourbon') ||
    combined.includes('absolut') ||
    combined.includes('ውስኪ')
  ) {
    return true;
  }
  const locLower = locationOrDept.toLowerCase();
  return locLower.startsWith('event hall') || locLower.includes('event hall / bar');
}

function cleanLocationLabel(raw: string): string {
  return raw
    .replace(/\s*\/\s*Hall\s*\([^)]*\)/gi, '')
    .replace(/\s*\/\s*Hall/gi, '')
    .replace(/Event Hall\s*\/\s*/gi, '')
    .replace(/\s*\(ሬስቶራንት\/አዳራሽ\)/g, ' (ሬስቶራንት)')
    .replace(/\s*\(አዳራሽ\/ባር\)/g, ' (ባር)')
    .replace(/Cashier\s*\/\s*Reception/gi, 'Cashier')
    .replace(/Housekeeping/gi, 'Cleaning & Facility')
    .trim();
}

export async function loadHotelCatalogFromCsvs(zeroStock = true): Promise<InventoryItem[]> {
  const today = getTodayISO();
  const items: InventoryItem[] = [];

  const [bevRes, kitRes, conRes, fixRes] = await Promise.all([
    fetch('/assets/aistudio/ethiopian_beverages_list_c406801a.csv'),
    fetch('/assets/aistudio/ethiopian_kitchen_ingredients_e382f284.csv'),
    fetch('/assets/aistudio/hotel_consumables_list_9f2cf0c2.csv'),
    fetch('/assets/aistudio/hotel_fixed_assets_list_2170e7c2.csv'),
  ]);

  if (bevRes.ok) {
    const rows = parseCSV(await bevRes.text()).slice(1);
    rows.forEach((cols, idx) => {
      const [rawName = '', subCategory = '', brand = '', sellingUnit = 'Bottle', stockInUnit = 'Crate'] = cols;
      if (!rawName || isExcludedCatalogItem(rawName, subCategory, brand)) return;
      const { amharicName, name } = splitBilingualLabel(rawName);
      items.push({
        id: `cat-bv-${idx + 1}`,
        sku: `BV-${String(idx + 1).padStart(3, '0')}`,
        name,
        amharicName,
        category: 'beverages_bar',
        subCategory,
        brandOrLocation: brand,
        unit: stockInUnit.split('/')[0].trim() || 'Crate',
        stockInUnit: `${stockInUnit} · Sell: ${sellingUnit}`,
        quantity: zeroStock ? 0 : 0,
        kitchenQty: 0,
        barQty: 0,
        minThreshold: 5,
        wacCost: 0,
        layers: [],
        lastUpdated: today,
      });
    });
  }

  if (kitRes.ok) {
    const rows = parseCSV(await kitRes.text()).slice(1);
    rows.forEach((cols, idx) => {
      const [rawName = '', subCategory = '', issueUnit = 'Kg', stockInUnit = 'Kg', storage = 'Dry Store'] = cols;
      if (!rawName || isExcludedCatalogItem(rawName, subCategory, storage)) return;
      const { amharicName, name } = splitBilingualLabel(rawName);
      items.push({
        id: `cat-fd-${idx + 1}`,
        sku: `FD-${String(idx + 1).padStart(3, '0')}`,
        name,
        amharicName,
        category: 'food_kitchen',
        subCategory,
        brandOrLocation: storage,
        unit: issueUnit.split('/')[0].trim() || 'Kg',
        stockInUnit,
        quantity: 0,
        kitchenQty: 0,
        barQty: 0,
        minThreshold: 10,
        wacCost: 0,
        layers: [],
        lastUpdated: today,
      });
    });
  }

  if (conRes.ok) {
    const rows = parseCSV(await conRes.text()).slice(1);
    rows.forEach((cols, idx) => {
      const [rawName = '', subCategory = '', issueUnit = 'Piece', stockInUnit = 'Pack', dept = 'Cleaning & Facility'] = cols;
      if (!rawName || isExcludedCatalogItem(rawName, subCategory, dept)) return;
      const { amharicName, name } = splitBilingualLabel(rawName);
      items.push({
        id: `cat-hk-${idx + 1}`,
        sku: `HK-${String(idx + 1).padStart(3, '0')}`,
        name,
        amharicName,
        category: 'housekeeping',
        subCategory,
        brandOrLocation: cleanLocationLabel(dept),
        unit: issueUnit.split('/')[0].trim() || 'Piece',
        stockInUnit,
        quantity: 0,
        kitchenQty: 0,
        barQty: 0,
        minThreshold: 10,
        wacCost: 0,
        layers: [],
        lastUpdated: today,
      });
    });
  }

  if (fixRes.ok) {
    const rows = parseCSV(await fixRes.text()).slice(1);
    rows.forEach((cols, idx) => {
      const [
        assetCode = `FA-${idx + 1}`,
        rawName = '',
        subCategory = '',
        location = 'Restaurant',
        unit = 'Piece',
        lifespan = '5-8 Years',
        status = 'Active',
      ] = cols;
      if (!rawName || isExcludedCatalogItem(rawName, subCategory, location)) return;
      const { amharicName, name } = splitBilingualLabel(rawName);
      items.push({
        id: `cat-fa-${idx + 1}`,
        sku: assetCode,
        name,
        amharicName,
        category: 'fixed_assets',
        subCategory,
        brandOrLocation: cleanLocationLabel(location),
        unit: unit.split('/')[0].trim() || 'Piece',
        lifespan,
        assetStatus: status,
        quantity: 0,
        kitchenQty: 0,
        barQty: 0,
        minThreshold: 1,
        wacCost: 0,
        layers: [],
        lastUpdated: today,
      });
    });
  }

  return items;
}
