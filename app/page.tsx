"use client";

import { useEffect, useMemo, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { signOut } from "firebase/auth";
import { collection, getDocs, query, where } from "firebase/firestore";
import {
  ArrowRight,
  CalendarClock,
  ChefHat,
  Clock,
  LogIn,
  LogOut,
  MapPin,
  MessageCircle,
  Phone,
  QrCode,
  ShieldCheck,
  UtensilsCrossed,
  Wallet,
} from "lucide-react";
import { auth, db, firebaseReady } from "@/lib/firebase";
import { bySortName, formatMoney } from "@/lib/format";
import { useSession } from "@/lib/session";
import { formatStoreTitle, INDUSTRY_PRESETS, THEME_PALETTES, useStoreSettings } from "@/lib/store-settings";
import type { Product } from "@/types";

export default function Home() {
  const { profile, ready } = useSession();
  const settings = useStoreSettings((state) => state.settings);
  const palette = THEME_PALETTES[settings.theme];
  const industryLabels = INDUSTRY_PRESETS[settings.industry].labels;
  const [products, setProducts] = useState<Product[]>([]);

  useEffect(() => {
    if (!firebaseReady) return;
    let active = true;
    void getDocs(query(collection(db, "products"), where("isActive", "==", true)))
      .then((snap) => {
        if (!active) return;
        const list = snap.docs
          .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as Product)
          .filter((item) => item.isAvailable)
          .sort(bySortName);
        setProducts(list);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const featuredProducts = useMemo(() => {
    const withImages = products.filter((item) => Boolean(item.imageUrl));
    const withoutImages = products.filter((item) => !item.imageUrl);
    return [...withImages, ...withoutImages].slice(0, 4);
  }, [products]);

  return (
    <div className={`min-h-screen text-gray-900 ${palette.pageBg}`}>
      {/* Top Bar */}
      <header className={`sticky top-0 z-20 border-b-2 bg-gradient-to-r text-white shadow-md ${palette.headerBorder} ${palette.headerGradient}`}>
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3">
          <Link className="flex items-center gap-2.5" href="/">
            <span
              className={`flex h-9 w-9 items-center justify-center rounded-xl shadow-sm ${palette.badgeBg} ${palette.badgeText}`}
            >
              <UtensilsCrossed className="h-5 w-5" />
            </span>
            <div className="leading-tight">
              <div className="text-sm font-extrabold text-white sm:text-base">{settings.name}</div>
              {settings.subtitle && <div className="text-[11px] font-medium text-white/80">{settings.subtitle}</div>}
            </div>
          </Link>

          <div className="flex items-center gap-1.5 text-sm">
            {ready && profile ? (
              <>
                {profile.role !== "cashier" && settings.features.kitchen && (
                  <Link
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-white/25 sm:text-sm"
                    href="/kitchen"
                  >
                    <ChefHat className="h-4 w-4" />
                    <span>{industryLabels.kitchenLabel}</span>
                  </Link>
                )}
                {profile.role !== "kitchen" && (
                  <Link
                    className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold shadow-sm transition hover:opacity-90 sm:text-sm ${palette.badgeBg} ${palette.badgeText}`}
                    href="/admin"
                  >
                    {profile.role === "cashier" ? <Wallet className="h-4 w-4" /> : <ShieldCheck className="h-4 w-4" />}
                    <span>{profile.role === "cashier" ? "Thu ngân" : "Admin"}</span>
                  </Link>
                )}
                <button
                  className="inline-flex items-center gap-1.5 rounded-xl bg-black/20 px-2.5 py-1.5 text-xs font-medium text-white/90 transition hover:bg-black/35 sm:text-sm"
                  type="button"
                  onClick={() => void signOut(auth)}
                >
                  <LogOut className="h-4 w-4" />
                  <span className="hidden sm:inline">Thoát</span>
                </button>
              </>
            ) : (
              <Link
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold shadow-sm transition hover:opacity-90 sm:text-sm ${palette.badgeBg} ${palette.badgeText}`}
                href="/login"
              >
                <LogIn className="h-4 w-4" />
                <span>Đăng nhập</span>
              </Link>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-12 px-4 py-8 sm:py-12">
        {/* Hero Section with Official Restaurant Banner */}
        <section className={`overflow-hidden rounded-3xl border bg-white shadow-xl ${palette.cardBorder}`}>
          {settings.bannerUrl ? (
            <div className="overflow-hidden" style={{ backgroundColor: palette.accentHex }}>
              {settings.bannerUrl.startsWith("/") ? (
                <Image
                  alt={formatStoreTitle(settings)}
                  className="block w-full -translate-y-[3%] scale-[1.01] object-cover"
                  height={298}
                  priority
                  src={settings.bannerUrl}
                  width={2400}
                />
              ) : (
                // External custom banner URL from store settings
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  alt={formatStoreTitle(settings)}
                  className="block max-h-64 w-full object-cover"
                  referrerPolicy="no-referrer"
                  src={settings.bannerUrl}
                />
              )}
            </div>
          ) : (
            <div className={`bg-gradient-to-r px-6 py-8 text-white sm:px-10 ${palette.headerGradient}`}>
              <div className="text-2xl font-extrabold tracking-tight sm:text-3xl">{settings.name}</div>
              {settings.subtitle && <div className="mt-1 text-sm font-medium opacity-90">{settings.subtitle}</div>}
            </div>
          )}

          <div className={`bg-gradient-to-br px-6 py-7 sm:px-10 sm:py-9 ${palette.heroSoftBg}`}>
            <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
              <div className="max-w-2xl">
                <h1 className={`text-2xl font-extrabold tracking-tight sm:text-3xl ${palette.headingText}`}>
                  {settings.subtitle ? `${settings.name} · ${settings.subtitle}` : settings.name}
                </h1>
                {settings.tagline && (
                  <p className="mt-2 text-sm leading-relaxed text-gray-600 sm:text-base">{settings.tagline}</p>
                )}

                <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-gray-600 sm:text-sm">
                  {settings.phone && (
                    <a
                      className="inline-flex items-center gap-1.5 font-medium text-gray-700 transition hover:underline"
                      href={`tel:${settings.phone.replace(/[^\d+]/g, "")}`}
                    >
                      <Phone className="h-4 w-4" style={{ color: palette.previewHex }} />
                      {settings.phone}
                    </a>
                  )}
                  {settings.address && (
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="h-4 w-4 shrink-0" style={{ color: palette.previewHex }} />
                      {settings.address}
                    </span>
                  )}
                  {settings.facebookUrl && (
                    <a
                      className="inline-flex items-center gap-1.5 font-medium text-blue-600 transition hover:underline"
                      href={settings.facebookUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <MessageCircle className="h-4 w-4" />
                      Fanpage Facebook
                    </a>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-3">
                <Link
                  className={`inline-flex items-center gap-2 rounded-2xl bg-gradient-to-r px-5 py-3.5 text-sm font-bold text-white shadow-lg transition sm:text-base ${palette.primaryBtn}`}
                  href="/customer"
                >
                  <UtensilsCrossed className="h-5 w-5" />
                  <span>{industryLabels.menuCta}</span>
                  <ArrowRight className="h-4 w-4" />
                </Link>
                {settings.features.reservations && (
                  <Link
                    className={`inline-flex items-center gap-2 rounded-2xl border border-amber-300 px-5 py-3.5 text-sm font-bold shadow-md transition hover:opacity-90 sm:text-base ${palette.badgeBg} ${palette.badgeText}`}
                    href="/booking"
                  >
                    <CalendarClock className="h-5 w-5" />
                    <span>Đặt bàn trước</span>
                  </Link>
                )}
              </div>
            </div>

            <div className={`mt-7 grid gap-3 border-t pt-5 sm:grid-cols-3 ${palette.softDivider}`}>
              {industryLabels.highlights.map((item, idx) => (
                <div className="flex items-center gap-3" key={item.title}>
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${palette.badgeBg} ${palette.badgeText}`}
                  >
                    {idx === 0 ? (
                      <UtensilsCrossed className="h-4 w-4" />
                    ) : idx === 1 ? (
                      <QrCode className="h-4 w-4" />
                    ) : (
                      <Clock className="h-4 w-4" />
                    )}
                  </span>
                  <div>
                    <div className="text-sm font-semibold text-gray-900">{item.title}</div>
                    <div className="text-xs text-gray-500">{item.desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Featured Products Preview */}
        {featuredProducts.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-end justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: palette.previewHex }}>
                  {industryLabels.featuredEyebrow}
                </p>
                <h2 className="mt-0.5 text-xl font-bold text-gray-900 sm:text-2xl">{industryLabels.featuredHeading}</h2>
              </div>
              <Link
                className="inline-flex items-center gap-1 text-sm font-semibold hover:underline"
                href="/customer"
                style={{ color: palette.previewHex }}
              >
                Xem tất cả ({products.length})
                <ArrowRight className="h-4 w-4" />
              </Link>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {featuredProducts.map((product) => (
                <Link
                  className={`group overflow-hidden rounded-2xl border bg-white shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${palette.cardBorder}`}
                  href="/customer"
                  key={product.id}
                >
                  <DishPhoto name={product.name} placeholderBg={palette.placeholderBg} url={product.imageUrl} />
                  <div className="p-4">
                    <h3 className="truncate font-bold text-gray-900">{product.name}</h3>
                    {settings.features.bilingualJa && product.nameJa && (
                      <p className="mt-0.5 truncate text-sm font-medium text-amber-800/90">{product.nameJa}</p>
                    )}
                    {product.description && (
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-gray-500">{product.description}</p>
                    )}
                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-base font-bold" style={{ color: palette.previewHex }}>
                        {formatMoney(product.price, product.currency ?? settings.defaultCurrency)}
                      </span>
                      <span
                        className={`rounded-lg px-2.5 py-1 text-xs font-semibold transition ${palette.badgeBg} ${palette.badgeText}`}
                      >
                        {industryLabels.cardCta}
                      </span>
                    </div>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        )}

      </main>

      {/* Footer */}
      <footer className={`mt-10 border-t py-6 text-center text-xs text-gray-500 ${palette.softDivider}`}>
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-2 px-4 sm:flex-row">
          <span>© {formatStoreTitle(settings)}</span>
          {!profile && (
            <Link className="font-medium text-gray-500 underline-offset-2 hover:underline" href="/login">
              Đăng nhập
            </Link>
          )}
        </div>
      </footer>
    </div>
  );
}

function DishPhoto({ url, name, placeholderBg }: { url?: string; name: string; placeholderBg: string }) {
  const [failed, setFailed] = useState(false);

  if (!url || failed) {
    return (
      <div className={`flex aspect-[4/3] w-full items-center justify-center bg-gradient-to-br ${placeholderBg}`}>
        <UtensilsCrossed className="h-10 w-10" />
      </div>
    );
  }

  return (
    <div className="aspect-[4/3] w-full overflow-hidden bg-gray-100">
      {/* External menu photos are arbitrary URLs, so a plain image is intentional. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        alt={name}
        className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
        referrerPolicy="no-referrer"
        src={url}
        onError={() => setFailed(true)}
      />
    </div>
  );
}
