"use client";

import { useState } from "react";
import { doc, serverTimestamp, setDoc } from "firebase/firestore";
import { Check, Palette, RotateCcw, Save, Settings, Store } from "lucide-react";
import { db, ensureFirebase } from "@/lib/firebase";
import { firebaseMessage } from "@/lib/firebase-error";
import { CURRENCIES } from "@/lib/format";
import {
  DEFAULT_STORE_SETTINGS,
  INDUSTRY_PRESETS,
  THEME_PALETTES,
  useStoreSettings,
  type IndustryType,
  type StoreFeatures,
  type StoreSettings,
  type ThemePreset,
} from "@/lib/store-settings";
import type { Currency } from "@/types";
import { inputClass } from "@/components/ui";

export function SettingsPanel() {
  const settings = useStoreSettings((state) => state.settings);
  const [draft, setDraft] = useState<StoreSettings>(() => ({
    ...settings,
    features: { ...settings.features },
  }));
  const [saving, setSaving] = useState(false);
  const [success, setSuccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selectIndustry = (industry: IndustryType) => {
    const preset = INDUSTRY_PRESETS[industry];
    setDraft((prev) => ({
      ...prev,
      industry,
      features: { ...preset.defaultFeatures },
    }));
  };

  const toggleFeature = (key: keyof StoreFeatures) => {
    setDraft((prev) => ({
      ...prev,
      features: {
        ...prev.features,
        [key]: !prev.features[key],
      },
    }));
  };

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!draft.name.trim()) {
      setError("Vui lòng nhập tên thương hiệu / cửa hàng.");
      return;
    }
    setSaving(true);
    setError(null);
    setSuccess(null);
    try {
      ensureFirebase();
      await setDoc(
        doc(db, "settings", "store"),
        {
          ...draft,
          name: draft.name.trim(),
          subtitle: draft.subtitle.trim(),
          tagline: draft.tagline.trim(),
          address: draft.address.trim(),
          phone: draft.phone.trim(),
          facebookUrl: draft.facebookUrl.trim(),
          messengerUrl: draft.messengerUrl.trim(),
          bannerUrl: draft.bannerUrl.trim(),
          logoUrl: draft.logoUrl.trim(),
          receiptFooter: draft.receiptFooter.trim(),
          receiptFooterSub: draft.receiptFooterSub.trim(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      setSuccess("Đã lưu cấu hình thương hiệu & ngành nghề. Toàn bộ giao diện, bill K80 và QR đã tự cập nhật!");
    } catch (saveError) {
      setError(firebaseMessage(saveError));
    } finally {
      setSaving(false);
    }
  };

  const resetDefaults = () => {
    if (!window.confirm("Khôi phục cấu hình mặc định (Him Lam Restaurants)?")) return;
    setDraft({
      ...DEFAULT_STORE_SETTINGS,
      features: { ...DEFAULT_STORE_SETTINGS.features },
    });
  };

  return (
    <form className="space-y-5" onSubmit={handleSave}>
      {error && <p className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {success && <p className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">{success}</p>}

      {/* Section 1: Industry & Feature Flags */}
      <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Settings className="h-5 w-5 text-blue-600" />
          <div>
            <h2 className="text-base font-bold text-gray-900">Ngành nghề &amp; Tính năng vận hành</h2>
            <p className="text-xs text-gray-500">
              Chọn mô hình kinh doanh để tự động điều chỉnh thuật ngữ và bật/tắt các màn hình phù hợp.
            </p>
          </div>
        </div>

        <div className="grid gap-3 md:grid-cols-3">
          {(Object.keys(INDUSTRY_PRESETS) as IndustryType[]).map((key) => {
            const preset = INDUSTRY_PRESETS[key];
            const active = draft.industry === key;
            return (
              <button
                className={`relative rounded-2xl border p-4 text-left transition ${
                  active
                    ? "border-blue-600 bg-blue-50/70 ring-2 ring-blue-100"
                    : "border-gray-200 bg-white hover:border-blue-300 hover:bg-gray-50"
                }`}
                key={key}
                type="button"
                onClick={() => selectIndustry(key)}
              >
                {active && (
                  <span className="absolute top-3 right-3 flex h-5 w-5 items-center justify-center rounded-full bg-blue-600 text-white">
                    <Check className="h-3 w-3 stroke-[3]" />
                  </span>
                )}
                <div className="text-sm font-bold text-gray-900">{preset.label}</div>
                <p className="mt-1 text-xs leading-relaxed text-gray-500">{preset.description}</p>
              </button>
            );
          })}
        </div>

        <div className="mt-4 border-t border-gray-100 pt-4">
          <div className="mb-2.5 text-xs font-semibold uppercase tracking-wide text-gray-500">
            Tùy chỉnh bật/tắt module
          </div>
          <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
            {(
              [
                { key: "tables", label: "Quản lý Bàn & QR" },
                { key: "kitchen", label: "Màn hình Bếp / Pha chế" },
                { key: "reservations", label: "Đặt bàn trước" },
                { key: "inventory", label: "Quản lý Kho" },
                { key: "bilingualJa", label: "Song ngữ tiếng Nhật" },
              ] as const
            ).map((item) => (
              <label
                className={`flex cursor-pointer items-center gap-2.5 rounded-xl border px-3 py-2.5 text-xs font-semibold transition ${
                  draft.features[item.key]
                    ? "border-blue-200 bg-blue-50/50 text-blue-900"
                    : "border-gray-200 bg-gray-50 text-gray-500"
                }`}
                key={item.key}
              >
                <input
                  checked={draft.features[item.key]}
                  className="h-4 w-4 accent-blue-600"
                  type="checkbox"
                  onChange={() => toggleFeature(item.key)}
                />
                <span>{item.label}</span>
              </label>
            ))}
          </div>
        </div>
      </section>

      {/* Section 2: Brand Identity */}
      <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Store className="h-5 w-5 text-orange-600" />
          <div>
            <h2 className="text-base font-bold text-gray-900">Thông tin thương hiệu &amp; Hóa đơn</h2>
            <p className="text-xs text-gray-500">
              Hiển thị đồng bộ trên Trang chủ, Đăng nhập, Menu khách, Đặt bàn, ảnh QR tải xuống và Bill K80.
            </p>
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-xs font-semibold text-gray-700">
            Tên thương hiệu / Quán *
            <input
              className={`${inputClass} mt-1`}
              placeholder="Ví dụ: Quán Phở Hà Nội / The Coffee House"
              value={draft.name}
              onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
            />
          </label>

          <label className="block text-xs font-semibold text-gray-700">
            Phụ đề / Tên ngôn ngữ phụ (tùy chọn)
            <input
              className={`${inputClass} mt-1`}
              placeholder="Ví dụ: ベトナム料理 / Specialty Coffee"
              value={draft.subtitle}
              onChange={(event) => setDraft((prev) => ({ ...prev, subtitle: event.target.value }))}
            />
          </label>

          <label className="block text-xs font-semibold text-gray-700 sm:col-span-2">
            Mô tả ngắn trên trang chủ
            <textarea
              className={`${inputClass} mt-1 min-h-[72px]`}
              placeholder="Giới thiệu ngắn về quán hoặc cửa hàng..."
              value={draft.tagline}
              onChange={(event) => setDraft((prev) => ({ ...prev, tagline: event.target.value }))}
            />
          </label>

          <label className="block text-xs font-semibold text-gray-700 sm:col-span-2">
            Địa chỉ (hiện ở trang chủ, chân trang và Bill K80)
            <input
              className={`${inputClass} mt-1`}
              placeholder="Địa chỉ cửa hàng..."
              value={draft.address}
              onChange={(event) => setDraft((prev) => ({ ...prev, address: event.target.value }))}
            />
          </label>

          <label className="block text-xs font-semibold text-gray-700">
            Số điện thoại
            <input
              className={`${inputClass} mt-1`}
              placeholder="070-8947-6868"
              value={draft.phone}
              onChange={(event) => setDraft((prev) => ({ ...prev, phone: event.target.value }))}
            />
          </label>

          <label className="block text-xs font-semibold text-gray-700">
            Đơn vị tiền tệ mặc định
            <select
              className={`${inputClass} mt-1`}
              value={draft.defaultCurrency}
              onChange={(event) =>
                setDraft((prev) => ({ ...prev, defaultCurrency: event.target.value as Currency }))
              }
            >
              {CURRENCIES.map((cur) => (
                <option key={cur.value} value={cur.value}>
                  {cur.label}
                </option>
              ))}
            </select>
          </label>

          <label className="block text-xs font-semibold text-gray-700">
            Link Fanpage Facebook (tùy chọn)
            <input
              className={`${inputClass} mt-1`}
              placeholder="https://www.facebook.com/..."
              value={draft.facebookUrl}
              onChange={(event) => setDraft((prev) => ({ ...prev, facebookUrl: event.target.value }))}
            />
          </label>

          <label className="block text-xs font-semibold text-gray-700">
            Link Messenger / Zalo đặt bàn (tùy chọn)
            <input
              className={`${inputClass} mt-1`}
              placeholder="https://m.me/..."
              value={draft.messengerUrl}
              onChange={(event) => setDraft((prev) => ({ ...prev, messengerUrl: event.target.value }))}
            />
          </label>

          <label className="block text-xs font-semibold text-gray-700 sm:col-span-2">
            URL ảnh Banner trang chủ (để trống nếu dùng nền màu thương hiệu)
            <input
              className={`${inputClass} mt-1`}
              placeholder="/himlam-banner.png hoặc https://..."
              value={draft.bannerUrl}
              onChange={(event) => setDraft((prev) => ({ ...prev, bannerUrl: event.target.value }))}
            />
          </label>

          <label className="block text-xs font-semibold text-gray-700">
            Lời cảm ơn cuối Bill K80 (dòng 1)
            <input
              className={`${inputClass} mt-1`}
              placeholder="Cảm ơn quý khách & Hẹn gặp lại!"
              value={draft.receiptFooter}
              onChange={(event) => setDraft((prev) => ({ ...prev, receiptFooter: event.target.value }))}
            />
          </label>

          <label className="block text-xs font-semibold text-gray-700">
            Lời cảm ơn cuối Bill K80 (dòng phụ)
            <input
              className={`${inputClass} mt-1`}
              placeholder="ご来店ありがとうございました"
              value={draft.receiptFooterSub}
              onChange={(event) => setDraft((prev) => ({ ...prev, receiptFooterSub: event.target.value }))}
            />
          </label>
        </div>
      </section>

      {/* Section 3: Theme Palette */}
      <section className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm">
        <div className="mb-4 flex items-center gap-2">
          <Palette className="h-5 w-5 text-violet-600" />
          <div>
            <h2 className="text-base font-bold text-gray-900">Màu sắc thương hiệu</h2>
            <p className="text-xs text-gray-500">Áp dụng cho Trang chủ, Màn hình đăng nhập và Menu khách hàng.</p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(Object.keys(THEME_PALETTES) as ThemePreset[]).map((key) => {
            const palette = THEME_PALETTES[key];
            const active = draft.theme === key;
            return (
              <button
                className={`flex items-center gap-3 rounded-2xl border p-3.5 text-left transition ${
                  active
                    ? "border-blue-600 bg-blue-50/50 ring-2 ring-blue-100"
                    : "border-gray-200 bg-white hover:border-gray-300"
                }`}
                key={key}
                type="button"
                onClick={() => setDraft((prev) => ({ ...prev, theme: key }))}
              >
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border-2 shadow-xs"
                  style={{ backgroundColor: palette.previewHex, borderColor: palette.accentHex }}
                >
                  {active && <Check className="h-4 w-4 text-white" />}
                </span>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-gray-900">{palette.label}</div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Save Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs font-semibold text-gray-600 transition hover:bg-gray-100"
          type="button"
          onClick={resetDefaults}
        >
          <RotateCcw className="h-4 w-4" />
          Khôi phục mặc định
        </button>

        <button
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-6 py-2.5 text-sm font-bold text-white shadow-sm transition hover:bg-blue-700 disabled:opacity-50"
          disabled={saving}
          type="submit"
        >
          <Save className="h-4 w-4" />
          <span>{saving ? "Đang lưu..." : "Lưu cấu hình cửa hàng"}</span>
        </button>
      </div>
    </form>
  );
}
