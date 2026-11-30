export type ThemeVersion = '1.0.0';

export type ThemeAccent = 'emerald' | 'cobalt';
export type ThemeRadius = 'structured' | 'soft';
export type ThemeHeroVariant = 'featured' | 'quiet';

export interface VitrineOptions {
  accent: ThemeAccent;
  density: 'comfortable' | 'compact';
  radius: ThemeRadius;
  heroVariant: ThemeHeroVariant;
  showServerStatus: boolean;
}

export interface MuralOptions {
  accent: ThemeAccent;
  radius: ThemeRadius;
  heroVariant: ThemeHeroVariant;
  /** Category bands painted in each category's colour, or in alternating Núcleo and Fluxo. */
  bands: 'color' | 'mono';
}

/** Light only, dark only, or both with a switch in the bar (following the system until used). */
export type CleanScheme = 'both' | 'light' | 'dark';

export interface CleanOptions {
  scheme: CleanScheme;
  /** The line under the server name, typed by the owner. Empty hides it. */
  tagline: string;
}

export type StorefrontThemeSelection =
  | { themeId: 'vitrine'; version: ThemeVersion; options: VitrineOptions }
  | { themeId: 'mural'; version: ThemeVersion; options: MuralOptions }
  | { themeId: 'clean'; version: ThemeVersion; options: CleanOptions };

export interface StorefrontIdentityView {
  slug: string;
  name: string;
  canonicalHost: string;
}

export interface StorefrontCategoryView {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  position: number;
}

export interface StorefrontProductView {
  id: string;
  categoryId: string | null;
  name: string;
  description: string;
  priceCents: number;
  currency: 'BRL';
  featured: boolean;
  imageUrls?: Partial<Record<'source' | 'thumbnail' | 'card', string>>;
  /** Every picture in display order, the cover first. */
  images?: Array<{ imageUrls: Partial<Record<'source' | 'thumbnail' | 'card', string>>; pixelated: boolean }>;
}

export interface StorefrontCatalogView {
  server: StorefrontIdentityView;
  theme: StorefrontThemeSelection;
  showHastyAttribution: boolean;
  /** Where players reach the seller: an https: or mailto: URL, or null. */
  supportUrl: string | null;
  /** The owner's square PNG icon (512px at most), or null for the drawn monogram. */
  iconUrl: string | null;
  /** The owner's 1200x630 link preview picture, or null for a product picture or the drawn card. */
  shareImageUrl: string | null;
  /** The owner's text above that picture, or null for the server's name and the catalog's description. */
  shareTitle: string | null;
  shareDescription: string | null;
  /**
   * The address players type in Minecraft to join (`play.example.com`, with a
   * port when it has one). Public by nature; null when the stored endpoint is
   * not a plain host. Never a storefront host (see AGENTS.md).
   */
  joinAddress: string | null;
  /**
   * Whether other hosts answer with a 301 to `server.canonicalHost`. Off when
   * the owner keeps the Hasty address serving the store next to the custom
   * domain; the canonical metadata still names the custom domain.
   */
  redirectToCanonical: boolean;
  /** When the public catalog last changed (server, categories or products on sale), an ISO instant. */
  updatedAt: string;
  categories: StorefrontCategoryView[];
  products: StorefrontProductView[];
}

export interface StorefrontCheckoutInput {
  playerName: string;
  items: { productId: string; quantity: number }[];
  paymentMethod?: 'pix' | 'provider_checkout';
  couponCode?: string;
}

export interface StorefrontCheckoutItemView {
  position: number;
  name: string;
  unitPriceCents: number;
  quantity: number;
}

export interface StorefrontOrderView {
  paymentPageToken: string | null;
  orderId: string;
  status: string;
  totalCents: number;
  currency: 'BRL';
  paymentUrl: string | null;
  createdAt: string;
  items: StorefrontCheckoutItemView[];
}

export interface StorefrontOrderStatusView {
  orderId: string;
  status: string;
  totalCents: number;
  paymentUrl: string | null;
  /** The purchase is in the player's inventory in the game: delivered, as far as the player is concerned. */
  inInventory: boolean;
}

export interface StorefrontCouponInput {
  code: string;
  items: StorefrontCheckoutInput['items'];
}

export interface StorefrontCouponQuote {
  code: string;
  discountType: 'percent' | 'fixed';
  discountPercent: number | null;
  discountCents: number | null;
  /** Which products the coupon discounts: every one, only the ones it names, or all but them. */
  productScope: 'all' | 'only' | 'except';
  subtotalCents: number;
  /** The part of `subtotalCents` the coupon covers; the discount and its minimum count only on it. */
  eligibleSubtotalCents: number;
  discountAppliedCents: number;
  totalCents: number;
}

export interface StorefrontPaymentPage {
  server: { name: string; joinAddress: string | null };
  order: {
    reference: string;
    playerName: string;
    giftRecipientName: string | null;
    status: string;
    inInventory: boolean;
    totalCents: number;
    discountCents: number;
    couponCode: string | null;
    currency: 'BRL';
    items: { name: string; quantity: number; lineTotalCents: number }[];
  };
  payable: boolean;
  inReview: boolean;
  gateways: { id: string; name: string }[];
}
