import { create } from "zustand";
import { isCurrency } from "@/lib/format";
import type { Currency } from "@/types";

export type IndustryType = "restaurant" | "cafe" | "retail";
export type ThemePreset = "crimson" | "coffee" | "ocean" | "emerald";

export interface StoreFeatures {
  kitchen: boolean;
  tables: boolean;
  reservations: boolean;
  inventory: boolean;
  bilingualJa: boolean;
}

export interface StoreSettings {
  name: string;
  subtitle: string;
  tagline: string;
  address: string;
  phone: string;
  facebookUrl: string;
  messengerUrl: string;
  bannerUrl: string;
  logoUrl: string;
  industry: IndustryType;
  theme: ThemePreset;
  defaultCurrency: Currency;
  receiptFooter: string;
  receiptFooterSub: string;
  features: StoreFeatures;
}

export interface IndustryPresetInfo {
  id: IndustryType;
  label: string;
  description: string;
  defaultFeatures: StoreFeatures;
  labels: {
    itemTab: string;
    itemSingular: string;
    kitchenLabel: string;
    menuCta: string;
    orderModeHint: string;
    featuredEyebrow: string;
    featuredHeading: string;
    cardCta: string;
    highlights: [
      { title: string; desc: string },
      { title: string; desc: string },
      { title: string; desc: string },
    ];
  };
}

export const INDUSTRY_PRESETS: Record<IndustryType, IndustryPresetInfo> = {
  restaurant: {
    id: "restaurant",
    label: "Nhà hàng / Quán ăn",
    description: "Đủ tính năng: Sơ đồ bàn QR, Màn hình Bếp, Đặt bàn, Kho, Thu ngân & In bill K80.",
    defaultFeatures: {
      kitchen: true,
      tables: true,
      reservations: true,
      inventory: true,
      bilingualJa: true,
    },
    labels: {
      itemTab: "Món",
      itemSingular: "món",
      kitchenLabel: "Bếp",
      menuCta: "Xem thực đơn",
      orderModeHint: "Quét mã QR tại bàn hoặc xem thực đơn trực tuyến để gọi món nhanh chóng.",
      featuredEyebrow: "Thực đơn hôm nay",
      featuredHeading: "Món nổi bật",
      cardCta: "Xem menu",
      highlights: [
        { title: "Món ngon chuẩn vị", desc: "Nguyên liệu tươi mới mỗi ngày" },
        { title: "Đặt món qua QR tại bàn", desc: "Chuyển thẳng vào bếp realtime" },
        { title: "Phục vụ tận tâm", desc: "Hỗ trợ ghi chú khẩu vị riêng" },
      ],
    },
  },
  cafe: {
    id: "cafe",
    label: "Cà phê / Trà sữa",
    description: "Tối ưu cho quầy pha chế, bán mang về / tại bàn nhanh, không bắt buộc đặt bàn trước.",
    defaultFeatures: {
      kitchen: true,
      tables: true,
      reservations: false,
      inventory: true,
      bilingualJa: false,
    },
    labels: {
      itemTab: "Menu",
      itemSingular: "món",
      kitchenLabel: "Pha chế",
      menuCta: "Xem menu đồ uống",
      orderModeHint: "Chọn đồ uống yêu thích, đặt tại bàn qua QR hoặc mua mang về nhanh chóng.",
      featuredEyebrow: "Menu hôm nay",
      featuredHeading: "Đồ uống nổi bật",
      cardCta: "Xem menu",
      highlights: [
        { title: "Pha chế tươi mới", desc: "Hương vị đậm đà chuẩn gu" },
        { title: "Đặt nhanh tại quầy / bàn", desc: "Chuyển thẳng quầy pha chế" },
        { title: "Tùy chỉnh theo ý", desc: "Ghi chú lượng đá, đường, topping" },
      ],
    },
  },
  retail: {
    id: "retail",
    label: "Cửa hàng / Tiệm bánh / Bán lẻ",
    description: "Bán hàng nhanh tại quầy (POS), quản lý sản phẩm, tồn kho, hóa đơn và doanh thu.",
    defaultFeatures: {
      kitchen: false,
      tables: false,
      reservations: false,
      inventory: true,
      bilingualJa: false,
    },
    labels: {
      itemTab: "Sản phẩm",
      itemSingular: "sản phẩm",
      kitchenLabel: "Chuẩn bị",
      menuCta: "Xem sản phẩm",
      orderModeHint: "Khám phá danh mục sản phẩm mới nhất và đặt mua nhanh tại cửa hàng.",
      featuredEyebrow: "Danh mục cửa hàng",
      featuredHeading: "Sản phẩm nổi bật",
      cardCta: "Xem chi tiết",
      highlights: [
        { title: "Sản phẩm chọn lọc", desc: "Chất lượng đảm bảo mỗi ngày" },
        { title: "Thanh toán nhanh gọn", desc: "Xuất hóa đơn rõ ràng, minh bạch" },
        { title: "Tư vấn tận tâm", desc: "Hỗ trợ chọn sản phẩm phù hợp" },
      ],
    },
  },
};

export interface ThemePalette {
  id: ThemePreset;
  label: string;
  previewHex: string;
  accentHex: string;
  headerGradient: string;
  headerBorder: string;
  badgeBg: string;
  badgeText: string;
  primaryBtn: string;
  headingText: string;
  pillActive: string;
  loginHeaderBg: string;
  loginTitleText: string;
  pageBg: string;
  cardBorder: string;
  heroSoftBg: string;
  softDivider: string;
  placeholderBg: string;
}

export const THEME_PALETTES: Record<ThemePreset, ThemePalette> = {
  crimson: {
    id: "crimson",
    label: "Đỏ – Vàng (Nhà hàng Việt)",
    previewHex: "#9E1B16",
    accentHex: "#F8D54B",
    headerGradient: "from-[#8F1914] via-[#A62019] to-[#7A130F]",
    headerBorder: "border-[#F8D54B]",
    badgeBg: "bg-[#F8D54B]",
    badgeText: "text-[#7A130F]",
    primaryBtn: "from-[#9E1B16] to-red-700 hover:from-[#861612] hover:to-red-800",
    headingText: "text-[#8F1914]",
    pillActive: "bg-[#9E1B16] text-white",
    loginHeaderBg: "from-[#F8D54B] via-[#F7CE3E] to-[#F3C22E]",
    loginTitleText: "text-[#8F1914]",
    pageBg: "bg-[#FDFBF7]",
    cardBorder: "border-amber-300/80",
    heroSoftBg: "from-[#FFFDF5] via-white to-amber-50/80",
    softDivider: "border-amber-200/70",
    placeholderBg: "from-amber-50 to-orange-100/70 text-orange-300",
  },
  coffee: {
    id: "coffee",
    label: "Nâu – Kem (Cà phê / Tiệm bánh)",
    previewHex: "#6F4E37",
    accentHex: "#F3D5B5",
    headerGradient: "from-[#4A2C2A] via-[#5E3A2B] to-[#3B2321]",
    headerBorder: "border-[#E6C29F]",
    badgeBg: "bg-[#F3D5B5]",
    badgeText: "text-[#4A2C2A]",
    primaryBtn: "from-[#6F4E37] to-amber-800 hover:from-[#5C3F2C] hover:to-amber-900",
    headingText: "text-[#4A2C2A]",
    pillActive: "bg-[#6F4E37] text-white",
    loginHeaderBg: "from-[#F3D5B5] via-[#ECC8A3] to-[#E3B88C]",
    loginTitleText: "text-[#4A2C2A]",
    pageBg: "bg-[#FAF6F1]",
    cardBorder: "border-amber-200",
    heroSoftBg: "from-[#FFFBF5] via-white to-amber-50/70",
    softDivider: "border-amber-200/70",
    placeholderBg: "from-amber-50 to-stone-200/70 text-amber-400",
  },
  ocean: {
    id: "ocean",
    label: "Xanh Dương (Hiện đại / Bán lẻ)",
    previewHex: "#2563EB",
    accentHex: "#BFDBFE",
    headerGradient: "from-blue-800 via-blue-700 to-indigo-800",
    headerBorder: "border-sky-300",
    badgeBg: "bg-sky-100",
    badgeText: "text-blue-900",
    primaryBtn: "from-blue-600 to-indigo-600 hover:from-blue-700 hover:to-indigo-700",
    headingText: "text-blue-900",
    pillActive: "bg-blue-600 text-white",
    loginHeaderBg: "from-sky-100 via-blue-100 to-indigo-100",
    loginTitleText: "text-blue-900",
    pageBg: "bg-slate-50",
    cardBorder: "border-blue-200/80",
    heroSoftBg: "from-white via-white to-blue-50/80",
    softDivider: "border-blue-100",
    placeholderBg: "from-blue-50 to-indigo-100/70 text-blue-300",
  },
  emerald: {
    id: "emerald",
    label: "Xanh Lá (Trà sữa / Healthy)",
    previewHex: "#059669",
    accentHex: "#A7F3D0",
    headerGradient: "from-emerald-800 via-emerald-700 to-teal-800",
    headerBorder: "border-emerald-300",
    badgeBg: "bg-emerald-100",
    badgeText: "text-emerald-900",
    primaryBtn: "from-emerald-600 to-teal-600 hover:from-emerald-700 hover:to-teal-700",
    headingText: "text-emerald-900",
    pillActive: "bg-emerald-600 text-white",
    loginHeaderBg: "from-emerald-100 via-teal-100 to-green-100",
    loginTitleText: "text-emerald-900",
    pageBg: "bg-emerald-50/30",
    cardBorder: "border-emerald-200/80",
    heroSoftBg: "from-white via-white to-emerald-50/80",
    softDivider: "border-emerald-100",
    placeholderBg: "from-emerald-50 to-teal-100/70 text-emerald-300",
  },
};

export const DEFAULT_STORE_SETTINGS: StoreSettings = {
  name: "Him Lam Restaurants",
  subtitle: "ベトナム料理",
  tagline:
    "Hương vị truyền thống Việt Nam được chế biến tươi ngon mỗi ngày. Quét mã QR tại bàn hoặc xem thực đơn trực tuyến để gọi món nhanh chóng.",
  address: "〒532-0026 大阪府大阪市淀川区塚本2丁目28-14",
  phone: "070-8947-6868",
  facebookUrl: "https://www.facebook.com/profile.php?id=61578926090707",
  messengerUrl: "https://m.me/61578926090707",
  bannerUrl: "/himlam-banner.png",
  logoUrl: "",
  industry: "restaurant",
  theme: "crimson",
  defaultCurrency: "JPY",
  receiptFooter: "Cảm ơn quý khách & Hẹn gặp lại!",
  receiptFooterSub: "ご来店ありがとうございました",
  features: { ...INDUSTRY_PRESETS.restaurant.defaultFeatures },
};

export function mergeStoreSettings(raw: Partial<StoreSettings> | null | undefined): StoreSettings {
  if (!raw) return DEFAULT_STORE_SETTINGS;
  const industry: IndustryType =
    raw.industry && raw.industry in INDUSTRY_PRESETS ? raw.industry : DEFAULT_STORE_SETTINGS.industry;
  const theme: ThemePreset =
    raw.theme && raw.theme in THEME_PALETTES ? raw.theme : DEFAULT_STORE_SETTINGS.theme;
  const presetFeatures = INDUSTRY_PRESETS[industry].defaultFeatures;

  return {
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : DEFAULT_STORE_SETTINGS.name,
    subtitle: typeof raw.subtitle === "string" ? raw.subtitle.trim() : DEFAULT_STORE_SETTINGS.subtitle,
    tagline: typeof raw.tagline === "string" ? raw.tagline.trim() : DEFAULT_STORE_SETTINGS.tagline,
    address: typeof raw.address === "string" ? raw.address.trim() : DEFAULT_STORE_SETTINGS.address,
    phone: typeof raw.phone === "string" ? raw.phone.trim() : DEFAULT_STORE_SETTINGS.phone,
    facebookUrl: typeof raw.facebookUrl === "string" ? raw.facebookUrl.trim() : DEFAULT_STORE_SETTINGS.facebookUrl,
    messengerUrl: typeof raw.messengerUrl === "string" ? raw.messengerUrl.trim() : DEFAULT_STORE_SETTINGS.messengerUrl,
    bannerUrl: typeof raw.bannerUrl === "string" ? raw.bannerUrl.trim() : DEFAULT_STORE_SETTINGS.bannerUrl,
    logoUrl: typeof raw.logoUrl === "string" ? raw.logoUrl.trim() : DEFAULT_STORE_SETTINGS.logoUrl,
    industry,
    theme,
    defaultCurrency: isCurrency(raw.defaultCurrency)
      ? raw.defaultCurrency
      : DEFAULT_STORE_SETTINGS.defaultCurrency,
    receiptFooter:
      typeof raw.receiptFooter === "string" ? raw.receiptFooter.trim() : DEFAULT_STORE_SETTINGS.receiptFooter,
    receiptFooterSub:
      typeof raw.receiptFooterSub === "string" ? raw.receiptFooterSub.trim() : DEFAULT_STORE_SETTINGS.receiptFooterSub,
    features: {
      kitchen: typeof raw.features?.kitchen === "boolean" ? raw.features.kitchen : presetFeatures.kitchen,
      tables: typeof raw.features?.tables === "boolean" ? raw.features.tables : presetFeatures.tables,
      reservations:
        typeof raw.features?.reservations === "boolean" ? raw.features.reservations : presetFeatures.reservations,
      inventory: typeof raw.features?.inventory === "boolean" ? raw.features.inventory : presetFeatures.inventory,
      bilingualJa:
        typeof raw.features?.bilingualJa === "boolean" ? raw.features.bilingualJa : presetFeatures.bilingualJa,
    },
  };
}

interface StoreSettingsState {
  settings: StoreSettings;
  loaded: boolean;
  setSettings: (settings: StoreSettings) => void;
}

export const useStoreSettings = create<StoreSettingsState>((set) => ({
  settings: DEFAULT_STORE_SETTINGS,
  loaded: false,
  setSettings: (settings) => set({ settings, loaded: true }),
}));

export function getStoreSettings(): StoreSettings {
  return useStoreSettings.getState().settings;
}

export function formatStoreTitle(settings: StoreSettings) {
  return settings.subtitle ? `${settings.name} - ${settings.subtitle}` : settings.name;
}
