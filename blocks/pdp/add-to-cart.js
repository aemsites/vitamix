import { getMetadata } from '../../scripts/aem.js';
import {
  checkVariantOutOfStock, getLocaleAndLanguage, getPdpOverride,
} from '../../scripts/scripts.js';
import { getConfig } from '../../scripts/commerce-config.js';
import { logOperation, logError } from '../../scripts/operations-log.js';
import { isStorageAvailable } from '../../scripts/safe-storage.js';

/**
 * Shows (once) the notice that the cart can't be saved. Covers both blocked
 * site data and full site storage, since either makes storage unusable.
 * @param {Object} ph - Placeholders object
 * @param {HTMLElement} container - Add to cart container
 * @returns {HTMLElement} The notice element
 */
function showStorageBlockedNotice(ph, container) {
  let notice = container.querySelector('.pdp-storage-blocked');
  if (!notice) {
    notice = document.createElement('p');
    notice.classList.add('pdp-storage-blocked');
    notice.setAttribute('role', 'alert');
    notice.textContent = ph.storageBlocked
      || 'We couldn\'t save your cart in this browser. Please make sure cookies and site data are allowed for this site and that its storage isn\'t full (clearing this site\'s data can help), then reload the page.';
    container.appendChild(notice);
  }
  return notice;
}

/**
 * Renders "Find Locally" button container.
 * @param {Object} ph - Placeholders object
 * @param {HTMLElement} block - PDP block element
 * @returns {HTMLElement} Container div with the "Find Locally" button
 */
function renderFindLocally(ph, block) {
  const { locale, language } = getLocaleAndLanguage();
  const findLocallyContainer = document.createElement('div');
  findLocallyContainer.classList.add('add-to-cart');
  findLocallyContainer.innerHTML = `<a
    class="button emphasis pdp-find-locally-button"
    href="https://www.vitamix.com/${locale}/${language}/where-to-buy?productFamily=&productType=HH">${ph.findLocally || 'Find Locally'}</a>`;
  block.classList.add('pdp-find-locally');
  return findLocallyContainer;
}

/**
 * Appends the commercial dealer and expert consultation links to a PDP CTA container.
 * @param {Object} ph - Placeholders object
 * @param {HTMLElement} container - Container receiving the dealer CTA content
 * @param {boolean} isSecondary - Whether the dealer button follows Add to Cart
 */
function appendFindDealerCta(ph, container, isSecondary = false) {
  const { locale, language } = getLocaleAndLanguage();
  const findDealerButton = document.createElement('a');
  findDealerButton.classList.add('button', 'pdp-find-dealer-button');
  if (!isSecondary) findDealerButton.classList.add('emphasis');
  findDealerButton.href = `https://www.vitamix.com/${locale}/${language}/where-to-buy?`
    + 'productFamily=2205202&productType=COMM';
  findDealerButton.textContent = ph.findDealer || 'Find Dealer';

  const expertQuestion = document.createElement('p');
  const expertLink = document.createElement('a');
  expertLink.href = `https://www.vitamix.com/${locale}/${language}/commercial/resources/`
    + 'consult-an-expert';
  expertLink.textContent = ph.consultAnExpert || 'Have a question? Consult an expert.';
  expertQuestion.append(expertLink);

  container.append(findDealerButton, expertQuestion);
}

/**
 * Renders a "Find Dealer" button container for an unavailable product.
 * @param {Object} ph - Placeholders object
 * @param {HTMLElement} block - PDP block element
 * @returns {HTMLElement} Container div with "Find Dealer" button and expert consultation link
 */
function renderFindDealer(ph, block) {
  const findDealerContainer = document.createElement('div');
  findDealerContainer.classList.add('add-to-cart');
  appendFindDealerCta(ph, findDealerContainer);
  block.classList.add('pdp-find-dealer');
  return findDealerContainer;
}

/**
 * Toggles "fixed" class on "Add to Cart" container when the user scrolls.
 * @param {HTMLElement} container - "Add to Cart" container
 */
function toggleFixedAddToCart(container) {
  window.addEventListener('scroll', () => {
    // disable fixed behavior on desktop
    if (window.innerWidth >= 900) {
      container.classList.remove('fixed');
      container.removeAttribute('style');
      return;
    }

    const { scrollY } = window;

    // apply or remove "fixed" class
    if (scrollY > 0) {
      container.classList.add('fixed');
    } else {
      container.classList.remove('fixed');
      container.removeAttribute('style');
    }
  });
}

/**
 * Normalize a price into a number for the edge cart line item.
 * Offers expose a flat numeric price (string or number); simple products
 * without offers expose the Product Bus shape `{ currency, regular, final }`.
 * Returns `NaN` if no usable value can be extracted.
 * @param {string|number|{final?: string|number, regular?: string|number}} value
 * @returns {number}
 */
export function normalizeCartPrice(value) {
  if (value && typeof value === 'object') {
    return String(value.final ?? value.regular);
  }
  return String(value);
}

/**
 * Regular (list) price for an edge cart line when it is above the line price,
 * read from the offer's list price or a Product Bus `{ regular, final }` price.
 * @param {Object|undefined} offer - JSON-LD offer, or the product for simple products
 * @param {string} price - Normalized line price
 * @returns {string|undefined} Two-decimal string, or undefined when not discounted
 */
export function getCartRegularPrice(offer, price) {
  const value = offer?.priceSpecification?.price ?? offer?.price?.regular;
  const regular = parseFloat(value);
  return regular > parseFloat(price) ? regular.toFixed(2) : undefined;
}

/**
 * Extract shippingDimensions from a JSON-LD Offer's `shippingDetails`, converting
 * each schema.org `QuantitativeValue` back to the Product Bus `{ value, unit }` shape
 * the Commerce API expects on cart items. Returns `undefined` when the offer has no
 * shipping data, so callers can spread it conditionally onto the cart item.
 *
 * The pipeline preserves the original unit on `unitText` (e.g. `"lb"`) for this
 * round-trip, distinct from the UN/CEFACT `unitCode` (e.g. `"LBR"`).
 *
 * @param {Object} offer - A schema.org Offer object from the page JSON-LD
 * @returns {{weight: {value: number, unit: string}} | undefined}
 */
export function shippingDimensionsFromOffer(offer) {
  const w = offer?.shippingDetails?.weight;
  if (!w || typeof w.value !== 'number' || !w.unitText) return undefined;
  return { weight: { value: w.value, unit: w.unitText } };
}

/**
 * Build the `custom` fragment forwarded onto a cart line item from Product Bus.
 *
 * Only commercial products need to carry data today: the order body relays
 * `custom` verbatim to the Commerce API, and the EBS sync job reads
 * `item.custom.isCommercial === true` to set the "Commercial" order type.
 * Commercial is a product-level trait, so it is read from the parent product
 * rather than a selected variant. Returns an empty object for household
 * products so the spread adds nothing and their payloads stay unchanged.
 *
 * @param {Object} parent - The parent product object from Product Bus
 * @returns {{custom: {isCommercial: true}} | {}}
 */
export function resolveLineItemCustom(parent) {
  return parent?.custom?.isCommercial ? { custom: { isCommercial: true } } : {};
}

/**
 * Category url_keys of a product, kept on the cart line for promotion checks.
 * @param {Object} product - The product object from Product Bus
 * @returns {string[]|null} `null` when the product data has no `custom`
 */
export function getProductCategoryKeys(product) {
  if (!product?.custom || typeof product.custom !== 'object') return null;
  const entries = Array.isArray(product.custom.categories) ? product.custom.categories : [];
  return entries
    .map((entry) => (typeof entry === 'string' ? entry : entry?.url_key))
    .filter((key) => typeof key === 'string' && key);
}

function getCartCompatibility(parent) {
  const { type, compatibleWith, compatibilityGroup } = parent.custom || {};
  if (!compatibleWith && !compatibilityGroup) return null;
  return {
    ...(type ? { type } : {}),
    ...(compatibleWith ? { compatibleWith } : {}),
    ...(compatibilityGroup ? { compatibilityGroup } : {}),
  };
}

/**
 * Checks if a variant is available for sale.
 * @param {Object} variant - The variant object
 * @returns {boolean} True if the variant is available for sale, false otherwise
 */
export function isVariantAvailableForSale(variant) {
  const { managedStock, addToCart, comingSoon } = variant?.custom || {};

  // Authored `addToCart` override wins over the product bus custom.addToCart.
  const effectiveAddToCart = getPdpOverride('addToCart') || addToCart;
  if (!variant || effectiveAddToCart === 'No' || comingSoon === 'Yes') {
    return false;
  }
  // Respect explicit out-of-stock status regardless of managedStock.
  if (
    variant.availability === 'https://schema.org/OutOfStock'
    || variant.availability === 'OutOfStock'
  ) {
    return false;
  }

  if (managedStock === '0') {
    return true;
  }

  return !checkVariantOutOfStock(variant.sku);
}

/**
 * Determines whether a container rendered by `renderAddToCart` contains an
 * actual "Add to Cart" button, as opposed to a "Find Locally"/"Find Dealer"
 * CTA (rendered as `<a>` links) or an empty/hidden container (coming-soon,
 * out-of-stock bundles, or an authored `addToCart=No` override).
 *
 * NOTE: `pdp.js` and `options.js` currently keep their own inlined copies of
 * this logic rather than importing it from here — see the identical helpers
 * in those files for why (a stale cached add-to-cart.js without this export
 * could otherwise break their static import and leave the PDP block
 * undecorated). Once the CDN cache TTL for the rollout that introduced this
 * export has comfortably elapsed, those inlined copies can be deleted and
 * replaced with `import { hasAddToCartButton } from './add-to-cart.js'`.
 * @param {HTMLElement|string|null} container - Container returned by renderAddToCart
 * @returns {boolean} True if an "Add to Cart" button is present
 */
export function hasAddToCartButton(container) {
  return !!(container instanceof HTMLElement && container.querySelector('button'));
}

/**
 * Renders the main add to cart functionality with quantity selector and add to cart button.
 * Handles product variants, warranties, bundles, and cart integration with Magento.
 * Falls back to "Find Locally" or "Find Dealer" buttons based on product configuration.
 * @param {HTMLElement} block - PDP block element
 * @param {Object} parent - Parent product object
 * @returns {HTMLElement} Container div with either add to cart functionality or alternative buttons
 */
export default function renderAddToCart(ph, block, parent) {
  // Default selectedVariant to parent product, if simple product, selectedVariant will be undefined
  // TODO: this should be fixed with https://github.com/aemsites/vitamix/issues/185
  let selectedVariant = parent.offers?.[0]?.custom ? parent.offers[0] : parent;
  if (window.selectedVariant) {
    // If we actually have a selected variant, use it instead of the parent product
    const { sku: selectedSku } = window.selectedVariant;
    selectedVariant = parent.offers.find((variant) => variant.sku === selectedSku);
  }

  // Only look at findLocally and findDealer from parent product.
  // Authored overrides win over the product bus custom values.
  const findLocally = getPdpOverride('findLocally') || parent.custom.findLocally;
  const findDealer = getPdpOverride('findDealer') || parent.custom.findDealer;
  // The commercial flag comes from the product bus (same signal used by the
  // resources tab) and scopes the secondary dealer CTA to commercial products.
  const { isCommercial } = parent.custom;
  block.classList.remove('pdp-find-locally');
  block.classList.remove('pdp-find-dealer');

  // Coming-soon products cannot be added to cart or redirected to a local seller.
  // Keep an empty container so variant changes can restore the appropriate CTA.
  if (parent.custom.comingSoon === 'Yes' || selectedVariant?.custom?.comingSoon === 'Yes') {
    const emptyContainer = document.createElement('div');
    emptyContainer.classList.add('add-to-cart');
    return emptyContainer;
  }

  // Figure out if the selected variant is available for sale
  const isAvailableForSale = isVariantAvailableForSale(selectedVariant);

  // If the parent product is a bundle and is out of stock, return an empty string
  if (parent.custom.type === 'bundle' && parent.custom.parentAvailability === 'OutOfStock') {
    return '';
  }

  // If we have a selected variant, use it's custom object,
  // otherwise use the parent product's custom object
  const { custom } = selectedVariant || parent;
  const { managedStock } = custom;

  // When Manage Stock = 1 (for the variant) and the product is marked Out of Stock,
  // we always show the "Find Locally" button,
  // regardless of whether findLocally or findDealer is set to true or false.
  if (managedStock === '1' && !isAvailableForSale) {
    return renderFindLocally(ph, block);
  }

  //  check if product should show "Find Locally" instead of add to cart if:
  // findLocally is enabled, findDealer is enabled but not commercial, OR product is out of stock
  if (findLocally === 'Yes' && !isAvailableForSale) {
    return renderFindLocally(ph, block);
  }

  // check if product should show "Find Dealer" instead of add to cart
  if (findDealer === 'Yes' && !isAvailableForSale) {
    return renderFindDealer(ph, block);
  }

  // When an authored `addToCart=No` override is set and no find-locally/dealer
  // alternative applies, render nothing rather than falling through to the
  // button. This is gated strictly on the authored override (a metadata-table
  // value surfaced as a meta tag) and never on the product bus custom value,
  // which only lives in JSON-LD and is left untouched. As the last branch, it
  // also leaves every existing path (find locally/dealer, managed stock,
  // availability) behaving exactly as before.
  if (getPdpOverride('addToCart') === 'No') {
    return '';
  }
  // Prevent Add to Cart for unavailable products.
  if (!isAvailableForSale) {
    const emptyContainer = document.createElement('div');
    emptyContainer.classList.add('add-to-cart');
    return emptyContainer;
  }

  // create main add to cart container
  const addToCartContainer = document.createElement('div');
  addToCartContainer.classList.add('add-to-cart');

  toggleFixedAddToCart(addToCartContainer);

  // create and configure quantity label
  const quantityLabel = document.createElement('label');
  quantityLabel.textContent = `${ph.quantity || 'Quantity'}:`;
  quantityLabel.classList.add('pdp-quantity-label');
  quantityLabel.htmlFor = 'pdp-quantity-select';
  addToCartContainer.appendChild(quantityLabel);

  // create quantity selection container and dropdown
  const quantityContainer = document.createElement('div');
  quantityContainer.classList.add('quantity-container');
  const quantitySelect = document.createElement('select');
  quantitySelect.id = 'pdp-quantity-select';

  // per-product override (custom.maxCartQty) wins, otherwise use the global
  // commerce-config default
  const maxQuantity = custom.maxCartQty ? +custom.maxCartQty : (getConfig().maxCartQty || 3);

  // populate quantity dropdown with options from 1 to maxQuantity
  for (let i = 1; i <= maxQuantity; i += 1) {
    const option = document.createElement('option');
    option.value = i;
    option.textContent = i;
    quantitySelect.appendChild(option);
  }
  quantityContainer.appendChild(quantitySelect);

  // create and configure add to cart button
  const addToCartButton = document.createElement('button');
  addToCartButton.textContent = ph.addToCart || 'Add to Cart';

  // add click event handler for add to cart functionality
  addToCartButton.addEventListener('click', async () => {
    // Without site data the item would be lost as soon as the shopper leaves
    // the page (including the mobile redirect to the cart), so don't add it;
    // point them at the notice instead.
    if (!isStorageAvailable()) {
      const notice = showStorageBlockedNotice(ph, addToCartContainer);
      notice.scrollIntoView?.({ block: 'nearest' });
      return;
    }

    // update button state to show loading
    addToCartButton.textContent = ph.adding || 'Adding...';
    addToCartButton.disabled = true;
    addToCartButton.setAttribute('aria-disabled', 'true');

    // get selected quantity and product SKU
    const quantity = quantitySelect.value || 1;
    const sku = getMetadata('sku');

    // Magento-format selectedOptions (base64 UIDs). Used only by the Magento
    // branch below. The edge branch builds semantic {id, value} options inline.
    const selectedOptions = [];
    if (window.selectedVariant?.options?.uid) {
      selectedOptions.push(window.selectedVariant.options.uid);
    }
    if (window.selectedWarranty?.uid) {
      selectedOptions.push(window.selectedWarranty.uid);
    }
    if (parent.custom && parent.custom.requiredBundleOptions) {
      selectedOptions.push(...parent.custom.requiredBundleOptions);
    }

    let isRedirecting = false;
    try {
      if (window.useEdgeCheckout) {
        const cartApi = (await import('../../scripts/cart.js')).default;

        const { sku: variantSku } = selectedVariant;
        const targetSku = variantSku ?? sku;
        const notifyCartLimit = () => {
          window.cartQtyLimitAlerts ||= new Set();
          window.cartQtyLimitAlerts.add(targetSku);
          document.dispatchEvent(new CustomEvent('cart:limit', {
            detail: { sku: targetSku },
          }));
          document.dispatchEvent(new CustomEvent('pdp:add-to-cart', {
            detail: {
              item: { sku: targetSku },
              overLimit: true,
            },
          }));
        };

        // Cart.addItem enforces this after it has rebased on shared storage,
        // so a second tab cannot use its stale snapshot to exceed the limit.
        const requestedQty = parseInt(quantity, 10);

        // Prefer the selected variant's price so variant-specific pricing
        // wins; fall back to offers[0] for simple products, where
        // selectedVariant is the parent and has no top-level price.
        const priceOffer = selectedVariant.price != null ? selectedVariant : parent.offers?.[0];
        const rawPrice = priceOffer?.price;
        const price = normalizeCartPrice(rawPrice);
        const regularPrice = getCartRegularPrice(priceOffer, price);

        // Semantic {id, value} options for the edge cart. The edge cart
        // carries no Magento-specific data — UIDs stay on the Magento side.
        const semanticOptions = window.selectedVariant?.options
          ? Object.entries(window.selectedVariant.options)
            .filter(([k]) => k !== 'uid' && k !== 'name')
            .map(([id, value]) => ({ id, value }))
          : [];

        // Normalize warranty options from Product Bus into the cart convention.
        // Stashed whenever the product has any warranty options — the cart-page
        // selector renders the default tier as a read-only "(included)" line
        // for transparency even when there are no paid upgrades. Paid tiers
        // carry `path` referencing the published warranty product so the
        // Commerce API can validate the line's price.
        const warrantyOptions = (parent.custom?.options ?? []).map((opt) => ({
          sku: opt.sku,
          name: opt.name,
          price: opt.finalPrice ?? opt.price,
          ...(opt.path ? { path: opt.path } : {}),
          ...(opt.coverageYears ? { coverageYears: opt.coverageYears } : {}),
          ...(parseFloat(opt.finalPrice ?? opt.price) === 0 ? { isDefault: true } : {}),
        }));
        const availableWarranties = warrantyOptions.length > 0 ? warrantyOptions : null;
        const compatibility = getCartCompatibility(parent);
        const categories = getProductCategoryKeys(parent);

        // For simple products, `selectedVariant === parent` and shippingDetails
        // lives on the auto-generated single Offer; for variants it lives on
        // the variant offer itself. Read from the variant first, fall back to
        // the parent's first Offer for the simple-product case.
        const shippingDimensions = shippingDimensionsFromOffer(selectedVariant)
          ?? shippingDimensionsFromOffer(parent.offers?.[0]);

        const item = {
          sku: targetSku,
          parentSku: variantSku ? sku : undefined,
          quantity: requestedQty,
          price,
          name: parent.name,
          url: selectedVariant.url,
          path: new URL(selectedVariant.url).pathname,
          // Variant may not declare its own image (e.g. a bundle's first color
          // variant whose source `images` array is empty); fall back to the
          // parent product's first image.
          image: selectedVariant.image?.[0] ?? parent.image?.[0],
          variant: window.selectedVariant?.options?.color || '',
          selectedOptions: semanticOptions,
          // Forward the commercial flag from Product Bus so the order carries it
          // and the EBS sync job can set the "Commercial" order type.
          ...resolveLineItemCustom(parent),
          ...(parent.bundleItems ? { bundleItems: parent.bundleItems } : {}),
          ...((availableWarranties || compatibility || categories || regularPrice) ? {
            local: {
              ...(regularPrice ? { regularPrice } : {}),
              ...(availableWarranties ? { availableWarranties } : {}),
              ...(compatibility ? { compatibility } : {}),
              ...(categories ? { categories } : {}),
            },
          } : {}),
          ...(shippingDimensions ? { shippingDimensions } : {}),
        };
        const addedItem = await cartApi.addItem(item, { maxQuantity });
        if (!addedItem) {
          notifyCartLimit();
          return;
        }

        // If the PDP warranty selector has a paid tier selected, commit it
        // as a paired line item. The cart-page selector reads this state.
        const selectedTier = warrantyOptions
          .find((o) => o.sku === window.selectedWarranty?.sku);
        if (selectedTier && !selectedTier.isDefault) {
          await cartApi.addItem({
            sku: selectedTier.sku,
            path: selectedTier.path,
            quantity: addedItem.quantity,
            price: selectedTier.price,
            name: selectedTier.name,
            custom: {
              linkedTo: targetSku,
              ...(selectedTier.coverageYears
                ? { coverageYears: selectedTier.coverageYears }
                : {}),
            },
            local: { showInCart: false },
          });
        }

        logOperation('added-to-cart', { sku: targetSku, quantity: addedItem.quantity });
        document.dispatchEvent(new CustomEvent('pdp:add-to-cart', { detail: { item: addedItem } }));

        // On mobile the header cart badge is too subtle — redirect to the
        // cart page so the user gets clear feedback that the item was added.
        // Flush first so the cart page always receives the latest shared
        // localStorage snapshot before navigation.
        const redirectToCart = window.innerWidth < 900;
        if (redirectToCart) cartApi.flush();

        // Storage can also fail mid-add or during the flush (e.g. quota):
        // stay on the PDP so the in-memory item isn't lost to the navigation.
        if (!isStorageAvailable()) {
          showStorageBlockedNotice(ph, addToCartContainer);
          return;
        }
        if (redirectToCart) {
          const { locale, language } = getLocaleAndLanguage();
          window.location.href = `/${locale}/${language}/order/cart`;
          isRedirecting = true;
          return;
        }

        return;
      }

      // import required modules for cart functionality
      const { cartApi } = await import('../../scripts/minicart/api.js');
      const { updateMagentoCacheSections, getMagentoCache } = await import('../../scripts/storage/util.js');

      // cCheck and update customer cache if needed
      const currentCache = getMagentoCache();
      if (!currentCache?.customer) {
        await updateMagentoCacheSections(['customer']);
      }

      // add product to cart with selected options and quantity
      await cartApi.addToCart(sku, selectedOptions, quantity);
      logOperation('added-to-cart', { sku, quantity });

      // redirect to cart page after successful addition
      const { locale, language } = getLocaleAndLanguage();
      window.location.href = `/${locale}/${language}/checkout/cart/`;
      isRedirecting = true;
    } catch (error) {
      const flow = window.useEdgeCheckout ? 'edge' : 'magento';
      // Slack displays `message`, so include the checkout stack and canonical
      // product URL there. The query string stays out of telemetry.
      const errorMessage = `[${flow}] ${window.location.origin}${window.location.pathname} [sku:${sku}] ${error?.message || String(error)}`;
      logError('pdp.add-to-cart', error, {
        flow,
        sku,
        quantity,
        message: errorMessage,
      });
      // eslint-disable-next-line no-console
      console.error(errorMessage, error);
    } finally {
      if (!isRedirecting) {
        addToCartButton.textContent = ph.addToCart || 'Add to Cart';
        addToCartButton.disabled = false;
        addToCartButton.removeAttribute('aria-disabled');
      }
    }
  });

  // assemble the quantity container with select and button
  quantityContainer.appendChild(addToCartButton);

  // add quantity container to main add to cart container
  addToCartContainer.appendChild(quantityContainer);

  // The cart needs site data. When the browser blocks it, items can't survive
  // navigation to the cart, so tell the shopper how to fix it.
  if (!isStorageAvailable()) showStorageBlockedNotice(ph, addToCartContainer);

  // Saleable commercial products keep the dealer CTA as a secondary action.
  // Gate on isCommercial so non-commercial products (e.g. bundles) that carry
  // findDealer=Yes in the product bus don't surface the dealer button alongside
  // Add to Cart when they are in stock.
  if (findDealer === 'Yes' && isCommercial) {
    addToCartContainer.classList.add('pdp-add-to-cart-with-dealer');
    appendFindDealerCta(ph, addToCartContainer, true);
  }

  return addToCartContainer;
}
