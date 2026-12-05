import React, { useEffect, useMemo, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft,
  Check,
  Coffee,
  Copy,
  Globe,
  Printer,
  QrCode,
  Search,
  UtensilsCrossed,
  Wine,
  X,
} from 'lucide-react';
import { createSeedDatabase } from '../../data/seedData';
import { db as firestoreDb } from '../../firebase';
import { Language, MenuCategory, MenuItem } from '../../types/hotel';
import { isExcludedMenuItem, normalizeMenuCategory } from '../../utils/catalogLoader';
import { formatETB, getTodayISO } from '../../utils/ethiopianCalendar';
import { triggerA4Print } from '../../utils/exportUtils';

type PublicMenuItem = MenuItem & { unavailableToday?: boolean };

const BRAND_LOGO_URL =
  '/assets/aistudio/Sidama_Rediet_Hotel_Logo_dc875741.png';

const ALLOWED_MENU_CATEGORIES: MenuCategory[] = [
  'Non-Fasting & Meat Dishes',
  'Butchery & Meat',
  'Fasting Dishes',
  'Beers',
  'Spirits & Wines',
  'Soft Drinks & Water',
  'Coffee Only',
];

const CATEGORY_LABELS: Record<MenuCategory, { en: string; am: string }> = {
  'Non-Fasting & Meat Dishes': {
    en: 'Non-Fasting & Meat Dishes',
    am: 'የፍስክ እና የስጋ ምግቦች',
  },
  'Butchery & Meat': {
    en: 'Butchery & Meat (Kurt & Kitfo)',
    am: 'የስጋ ቤት / ቁርጥ እና ክትፎ',
  },
  'Fasting Dishes': {
    en: 'Fasting Dishes',
    am: 'የፆም ምግቦች',
  },
  Beers: {
    en: 'Beers',
    am: 'ቢራዎች',
  },
  'Spirits & Wines': {
    en: 'Spirits & Wines',
    am: 'አልኮል እና ወይኖች',
  },
  'Soft Drinks & Water': {
    en: 'Soft Drinks & Water',
    am: 'ለስላሳ መጠጦች እና ውሃ',
  },
  'Coffee Only': {
    en: 'Jebena Buna Only',
    am: 'የጀበና ቡና ብቻ',
  },
};

function sanitizePublicItems(rawItems: unknown[]): PublicMenuItem[] {
  const mapped: PublicMenuItem[] = [];
  for (const entry of rawItems) {
    if (!entry || typeof entry !== 'object') continue;
    const m = entry as Partial<PublicMenuItem>;
    const name = String(m.name ?? '').trim();
    const amharicName = String(m.amharicName ?? name).trim();
    const rawCat = String(m.category ?? '');
    if (!name || isExcludedMenuItem(name, amharicName, rawCat)) continue;
    const initialStation =
      m.station === 'bar' ? 'bar' : m.station === 'jebena_buna' ? 'jebena_buna' : 'kitchen';
    const category = normalizeMenuCategory(rawCat, name, initialStation);
    const station = category === 'Coffee Only' ? 'jebena_buna' : initialStation;
    mapped.push({
      id: String(m.id ?? `mnu-${mapped.length}`),
      code: String(m.code ?? '').trim() || `M-${mapped.length + 1}`,
      name,
      amharicName,
      category,
      station,
      price: Math.max(0, Number(m.price ?? 0)),
      available: m.available !== false,
      unavailableDate: typeof m.unavailableDate === 'string' ? m.unavailableDate : undefined,
      unavailableToday: Boolean(m.unavailableToday),
      recipe: Array.isArray(m.recipe) ? m.recipe : [],
    });
  }
  return mapped.sort((a, b) => a.code.localeCompare(b.code));
}

interface PublicQrMenuProps {
  initialLanguage?: Language;
  onBackToApp: () => void;
}

export const PublicQrMenu: React.FC<PublicQrMenuProps> = ({
  initialLanguage = 'en',
  onBackToApp,
}) => {
  const [language, setLanguage] = useState<Language>(initialLanguage);
  const [items, setItems] = useState<PublicMenuItem[]>(() =>
    sanitizePublicItems(createSeedDatabase().menuItems)
  );
  const [loading, setLoading] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | MenuCategory>('ALL');
  const [search, setSearch] = useState('');
  const todayISO = getTodayISO();

  useEffect(() => {
    let cancelled = false;

    const loadPublicCatalog = async () => {
      try {
        const snap = await getDoc(doc(firestoreDb, 'public_menu', 'catalog'));
        if (!cancelled && snap.exists()) {
          const data = snap.data();
          if (Array.isArray(data?.items) && data.items.length > 0) {
            const clean = sanitizePublicItems(data.items);
            if (clean.length > 0) {
              setItems(clean);
              setLoading(false);
              return;
            }
          }
        }
      } catch {
        // Fallback to REST API / seed catalog below
      }

      try {
        const res = await fetch('/api/public/menu');
        if (!cancelled && res.ok) {
          const data = (await res.json()) as { items?: unknown[] };
          if (Array.isArray(data.items) && data.items.length > 0) {
            const clean = sanitizePublicItems(data.items);
            if (clean.length > 0) {
              setItems(clean);
              setLoading(false);
              return;
            }
          }
        }
      } catch {
        // Fallback already initialized from seed
      }

      if (!cancelled) {
        setLoading(false);
      }
    };

    void loadPublicCatalog();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (selectedCategory !== 'ALL' && item.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.amharicName.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q)
      );
    });
  }, [items, selectedCategory, search]);

  const groupedCategories = useMemo(() => {
    const targetCats =
      selectedCategory === 'ALL' ? ALLOWED_MENU_CATEGORIES : [selectedCategory];
    return targetCats
      .map((cat) => ({
        category: cat,
        entries: filteredItems.filter((i) => i.category === cat),
      }))
      .filter((g) => g.entries.length > 0);
  }, [filteredItems, selectedCategory]);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900">
      {/* Crisp White & Warm Gold Hospitality Header */}
      <header className="bg-white border-b border-amber-200/90 shadow-xs">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3.5 min-w-0">
            <img
              src={BRAND_LOGO_URL}
              alt="Sidama Rediet Hotel"
              referrerPolicy="no-referrer"
              className="h-12 w-20 rounded-lg object-contain bg-white p-1 border border-amber-200 shrink-0"
            />
            <div className="min-w-0">
              <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700">
                ሲዳማ ረድኤት ሆቴል · Sidama Rediet Hotel
              </div>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900 truncate">
                {language === 'am' ? 'ዲጂታል ሜኑ (QR Menu)' : 'Digital Food & Beverage Menu'}
              </h1>
              <p className="text-[11px] text-slate-500">
                {language === 'am'
                  ? 'አለታ ወንዶ፣ ሲዳማ · ዋጋ በብር (ETB)'
                  : 'Aleta Wondo, Sidama · All Prices in ETB'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0 no-print">
            <button
              type="button"
              onClick={() => setLanguage((l) => (l === 'en' ? 'am' : 'en'))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 rounded-lg transition-colors cursor-pointer"
            >
              <Globe className="w-3.5 h-3.5 text-amber-700" />
              <span>{language === 'en' ? 'አማርኛ' : 'English'}</span>
            </button>
            <button
              type="button"
              onClick={onBackToApp}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#355A42] bg-[#ECFDF5] hover:bg-emerald-100 border border-[#A7D7B8] rounded-lg transition-colors cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-[#4D7C5B]" />
              <span>{language === 'am' ? 'ወደ መግቢያ' : 'Staff Portal'}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-4 sm:px-6 py-6 space-y-5">
        {/* Search & Category Filter Buttons */}
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 shadow-xs no-print">
          <div className="relative">
            <Search className="w-4 h-4 text-amber-600 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={
                language === 'am'
                  ? 'ምግብ፣ ቁርጥ፣ ቢራ፣ ለስላሳ ወይም የጀበና ቡና ይፈልጉ...'
                  : 'Search dishes, butchery/meat, beers, spirits, soft drinks, or Jebena Buna...'
              }
              className="w-full pl-9 pr-3 py-2 text-sm bg-slate-50/50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-amber-500 focus:bg-white"
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setSelectedCategory('ALL')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                selectedCategory === 'ALL'
                  ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50/70'
              }`}
            >
              {language === 'am' ? 'ሁሉም' : 'All Menu'}
            </button>
            {ALLOWED_MENU_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-amber-50/70'
                }`}
              >
                {language === 'am' ? CATEGORY_LABELS[cat].am : CATEGORY_LABELS[cat].en}
              </button>
            ))}
          </div>
        </div>

        {/* Menu Categories List */}
        {loading ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            {language === 'am' ? 'ሜኑ በመጫን ላይ...' : 'Loading live menu...'}
          </div>
        ) : groupedCategories.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            {language === 'am' ? 'ምንም የተገኘ የሜኑ ዝርዝር የለም።' : 'No menu items match your filter.'}
          </div>
        ) : (
          <div className="space-y-5">
            {groupedCategories.map(({ category, entries }) => {
              const Icon =
                category === 'Coffee Only'
                  ? Coffee
                  : category === 'Beers' ||
                    category === 'Spirits & Wines' ||
                    category === 'Soft Drinks & Water'
                  ? Wine
                  : UtensilsCrossed;
              const isSageGroup =
                category === 'Fasting Dishes' || category === 'Coffee Only';

              return (
                <section
                  key={category}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-xs"
                >
                  <div
                    className={`px-5 py-3.5 flex items-center justify-between gap-3 border-b ${
                      isSageGroup
                        ? 'bg-[#ECFDF5] border-[#A7D7B8] text-[#2F523B]'
                        : 'bg-amber-50/80 border-amber-200 text-slate-900'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          isSageGroup ? 'text-[#4D7C5B]' : 'text-amber-600'
                        }`}
                      />
                      <h2 className="text-sm font-bold tracking-wide">
                        {language === 'am'
                          ? CATEGORY_LABELS[category].am
                          : CATEGORY_LABELS[category].en}
                      </h2>
                    </div>
                    <span
                      className={`text-xs font-mono font-semibold tabular-nums ${
                        isSageGroup ? 'text-[#4D7C5B]' : 'text-amber-700'
                      }`}
                    >
                      {entries.length} {language === 'am' ? 'ዓይነት' : 'items'}
                    </span>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {entries.map((item) => {
                      const isUnavailableToday =
                        !item.available ||
                        item.unavailableDate === todayISO ||
                        Boolean(item.unavailableToday);
                      return (
                        <div
                          key={item.id}
                          className={`px-5 py-3.5 flex items-center justify-between gap-4 ${
                            !isUnavailableToday ? 'hover:bg-amber-50/30' : 'opacity-60 bg-slate-50/70'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-semibold text-slate-900 truncate">
                              {language === 'am'
                                ? item.amharicName || item.name
                                : item.name}
                            </div>
                            <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                              {item.code}
                              {language === 'en' && item.amharicName && item.amharicName !== item.name
                                ? ` · ${item.amharicName}`
                                : language === 'am' && item.name && item.name !== item.amharicName
                                ? ` · ${item.name}`
                                : ''}
                              {isUnavailableToday && (
                                <span className="ml-1.5 inline-flex items-center px-2 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 font-semibold text-[11px]">
                                  {language === 'am' ? 'ለዛሬ አልቋል' : 'Unavailable Today'}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="text-right shrink-0 font-mono tabular-nums">
                            <div className="text-base font-bold text-slate-900">
                              {formatETB(item.price, false)}
                            </div>
                            <div className="text-[11px] font-semibold text-amber-700">ETB</div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};

interface QrMenuModalProps {
  isOpen: boolean;
  onClose: () => void;
  language: Language;
  onOpenPublicMenu: () => void;
}

export const QrMenuModal: React.FC<QrMenuModalProps> = ({
  isOpen,
  onClose,
  language,
  onOpenPublicMenu,
}) => {
  const [copied, setCopied] = useState(false);

  if (!isOpen) return null;

  const menuUrl =
    typeof window !== 'undefined' ? `${window.location.origin}/menu` : '/menu';

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(menuUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 backdrop-blur-xs p-4">
      <div className="bg-white border border-amber-200 rounded-2xl shadow-xl max-w-md w-full overflow-hidden">
        <div className="px-5 py-4 bg-amber-50/80 text-slate-900 flex items-center justify-between border-b border-amber-200 no-print">
          <div className="flex items-center gap-2">
            <QrCode className="w-5 h-5 text-amber-600" />
            <h2 className="text-sm font-bold">
              {language === 'am'
                ? 'የሲዳማ ረድኤት ሆቴል ዲጂታል QR ሜኑ'
                : 'Sidama Rediet Digital QR Menu'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-500 hover:text-slate-900 rounded-md cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 flex flex-col items-center text-center space-y-4">
          <div className="text-xs font-bold tracking-wider uppercase text-amber-700">
            ሲዳማ ረድኤት ሆቴል · Sidama Rediet Hotel
          </div>
          <p className="text-xs text-slate-600">
            {language === 'am'
              ? 'ደንበኞች በስልካቸው ስካን በማድረግ የዕለቱን የምግብ፣ የስጋ ቤት፣ የመጠጥ እና የጀበና ቡና ሜኑ በETB ማየት ይችላሉ።'
              : 'Guests can scan this QR code to view live Food, Butchery/Meat, Beer, Spirit, Soft Drink, and Jebena Buna prices in ETB.'}
          </p>

          <div className="p-4 bg-white border-2 border-amber-400 rounded-xl shadow-xs">
            <QRCodeSVG
              value={menuUrl}
              size={196}
              level="M"
              includeMargin={false}
              bgColor="#ffffff"
              fgColor="#1e293b"
            />
          </div>

          <div className="w-full px-3 py-2 bg-[#F8FAFC] border border-slate-200 rounded-lg text-[11px] font-mono text-slate-700 break-all">
            {menuUrl}
          </div>

          <div className="w-full grid grid-cols-1 sm:grid-cols-3 gap-2 no-print">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-[#4D7C5B]" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-slate-500" />
              )}
              <span>
                {copied
                  ? language === 'am'
                    ? 'ተቀድቷል'
                    : 'Copied'
                  : language === 'am'
                  ? 'ሊንክ ቅዳ'
                  : 'Copy Link'}
              </span>
            </button>

            <button
              type="button"
              onClick={triggerA4Print}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5 text-slate-500" />
              <span>{language === 'am' ? 'QR አትም' : 'Print QR'}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenPublicMenu();
              }}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-white bg-amber-600 hover:bg-amber-700 rounded-lg cursor-pointer"
            >
              <QrCode className="w-3.5 h-3.5" />
              <span>{language === 'am' ? 'ሜኑ ክፈት' : 'Open Menu'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
