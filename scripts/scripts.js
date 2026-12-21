/*
 * Copyright 2020 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */

 /* stylelint-disable comment-empty-line-before */

@import url('colors.css');
@import url('containers.css');
@import url('typography.css');


:host,
:root {
  --color-brand-primary: var(--color-charcoal);
  --color-brand-secondary: var(--color-red);
  --color-brand-tertiary: var(--color-robin);
  --color-brand-quaternary: var(--color-asparagus);
  --color-brand-quinary: var(--color-moss);
  --color-brand-senary: var(--color-madder);

  /* layers */
  --layer-elevated: var(--color-gray-100);
  --layer-base: var(--color-gray-100);
  --layer-depth: var(--color-gray-200);
  --layer-pasteboard: var(--color-gray-300);

  /* colors */
  --color-background: var(--layer-base);
  --color-text: var(--color-charcoal);
  --color-link: var(--color-gray);
  --color-link-hover: var(--color-link);
  --color-eyebrow: var(--color-madder);

  /* fonts */
  --serif-font-family: 'sentinel', sentinel-fallback, georgia, serif;
  --sans-serif-font-family: 'gotham-narrow', gotham-narrow-fallback, helvetica, sans-serif;
  --body-font-family: var(--sans-serif-font-family);
  --heading-font-family: var(--serif-font-family);
  --code-font-family: monospace;

  /* spacing */
  --spacing-3xl: var(--spacing-800);
  --spacing-xxl: var(--spacing-700);
  --spacing-xl: var(--spacing-400);
  --spacing-l: var(--spacing-300);
  --spacing-m: var(--spacing-200);
  --spacing-s: var(--spacing-60);
  --spacing-xs: var(--spacing-40);
  --spacing-xxs: var(--spacing-20);

  /* shadows */
  --shadow-default: rgba(0 0 0 / 35%) 0 0 12px 2px;
  --shadow-hover: 0 2px 8px 0 var(--color-shadow);
  --shadow-dragged: 0 3px 12px 0 var(--color-shadow);

  /* widths and heights */
  --header-height: 68px;
  --horizontal-spacing: var(--spacing-400);
  --site-width: 2000px;
}

body.pdp-template {
  --site-width: 1440px;
}

body.cart-template {
  --site-width: 1440px;
}

@media (width >= 900px) {
  :host,
  :root {
    /* widths and heights */
    --horizontal-spacing: var(--spacing-800);
  }
}

@media (width >= 1000px) {
  :host,
  :root {
    /* widths and heights */
    --header-height: 84px;
  }
}

/* fallback fonts */
@font-face {
  font-family: sentinel-fallback;
  size-adjust: 93.86%;
  src: local('Georgia');
}

@font-face {
  font-family: gotham-narrow-fallback;
  size-adjust: 98.395%;
  src: local('Helvetica');
}

*,
*::before,
*::after {
  box-sizing: border-box;
}

html {
  scroll-behavior: smooth;
  scroll-padding-top: calc(var(--header-height) + 56px);
}

@media (width >= 800px) {
  html {
    scroll-padding-top: calc(var(--header-height) + 83px);
  }
}

body {
  display: none;
  margin: 0;
  color: var(--color-text);
  font-family: var(--body-font-family);
  font-size: var(--body-size-m);
  font-weight: 400;
  line-height: var(--line-height-m);
}

body.appear {
  display: block;
}

body[data-scroll='disabled'] {
  overflow-y: hidden;
}

header {
  min-height: var(--header-height);
  transition: height 0.2s, min-height 0.2s;
}

main {
  max-width: var(--site-width);
  background-color: var(--layer-base);
  padding-bottom: var(--spacing-500);
}

@media (width >= 900px) {
  main {
    margin: 0 auto;
  }
}

@media (width >= 1264px) {
  main {
    max-width: var(--site-width);
  }
}

/* sections */
main > .section {
  max-width: var(--site-width);
  margin: var(--spacing-500) 0;
  scroll-margin: 100px 0;
}

main > .section:first-of-type[class*='-container'] {
  margin-top: 0;
}

main > .section > div {
  margin: var(--horizontal-spacing) auto;
  padding: 0 var(--horizontal-spacing);
}

main > .section:first-of-type[class*='-container'] > div:first-child:not(.default-content-wrapper) {
  margin-top: 0;
}

main > .section > div.full-width {
  padding: 0;
}

/* section templates */
@media (width >= 1000px) {
  main .section[data-template='columns'] {
    display: grid;
    grid-template-columns: 1fr 3fr;
    align-items: center;
    gap: var(--horizontal-spacing);
    padding: 0 var(--horizontal-spacing);
  }

  main > .section[data-template='columns'] > div {
    width: 100%;
    padding: 0;
    text-align: left;
  }

  main > .section[data-template='columns'] > div .button-wrapper {
    justify-content: flex-start;
  }
}

/* section metadata */
main .section[data-collapse='top'],
main .section[data-collapse='both'] {
  margin-top: 0;
}
  
main .section[data-collapse='bottom'],
main .section[data-collapse='both'] {
  margin-bottom: 0;
}

main .section.light,
main .section.dark,
main .section.black {
  margin: 0;
  padding-top: var(--spacing-80);
  padding-bottom: var(--spacing-20);
}

main .section.light {
  background-color: var(--color-gray-200);
}

main .section.dark {
  background-color: var(--color-charcoal);
  color: var(--color-white);
}

main .section.black {
  background-color: var(--color-black);
  color: var(--color-white);
}

main .section.dark .eyebrow,
main .section.black .eyebrow,
main .section.dark a:any-link:not(.button),
main .section.black a:any-link:not(.button) {
  color: var(--color-gray-500);
}

main .section[data-background] {
  position: relative;
}

main .section[data-background] picture.section-background-image,
main .section[data-background] .section-background-video {
  position: absolute;
  inset: 0;
}

main .section[data-background] picture.section-background-image img,
main .section[data-background] video.section-background-video {
  width: 100%;
  height: 100%;
  object-fit: cover;
  object-position: center;
}

main .section.banner {
  display: flex;
  align-items: center;
  justify-content: center;
  position: relative;
  min-height: 250px;
  padding: var(--spacing-400);
  background-position: center;
  background-repeat: no-repeat;
  background-size: cover;
  text-align: center;
}

main .section.banner.overlay {
  min-height: 480px;
}

main .section.banner.overlay::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: 1;
}

main .section.banner.overlay.dark::before {
  background-color: var(--color-charcoal);
  opacity: 0.6;
}

/* stylelint-disable no-descending-specificity */
main > .section.banner > div {
  padding: 0;
}

@media (width >= 800px) {
  main .section.banner {
    min-height: 480px;
  }
}

main .section.banner,
main .section.banner > div {
  margin-top: 0;
  margin-bottom: 0;
}

main .section.banner > div {
  display: unset;
  z-index: 1;
  max-width: 70vw;
}

/* stylelint-enable no-descending-specificity */

@media (width >= 800px) {
  main .section.banner > div {
    max-width: 500px;
  }
}

main .nav-banner {
  border-bottom: var(--border-m) solid var(--color-white);
  padding: var(--spacing-60);
  background-color: var(--color-charcoal);
  color: var(--color-gray-100);
  font-size: var(--detail-size-l);
  text-align: center;
  transition: background-color 180ms ease, color 180ms ease;
}

/* multiple banners: static list, no rotation */
main .nav-banner-multi {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-60) var(--spacing-100);
}

main .nav-banner-list {
  display: flex;
  flex-direction: column;
  gap: var(--spacing-60) var(--spacing-100);
  margin: 0.75em 0;
  padding: 0;
  list-style: none;
}

main .nav-banner-item > :first-child {
  margin-top: 0;
}

main .nav-banner-item > :last-child {
  margin-bottom: 0;
}

/* mobile: show first message only until expanded */
main .nav-banner-multi:not(.nav-banner-expanded) .nav-banner-item:nth-child(n + 2) {
  display: none;
}

main .nav-banner-toggle {
  margin: 0;
  padding: var(--spacing-20) 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  text-decoration: underline;
  cursor: pointer;
}

main .nav-banner-toggle:focus-visible {
  outline: 2px solid currentcolor;
  outline-offset: 2px;
}

main .nav-banner-expanded {
  flex-direction: column;
  gap: 0;
}

main .nav-banner-expanded .nav-banner-list {
  margin-bottom: var(--spacing-60);
}

@media (width >= 800px) {
  /* desktop: first two side by side with a divider */
  main .nav-banner-multi:not(.nav-banner-expanded) .nav-banner-list {
    flex-direction: row;
  }

  main .nav-banner-multi:not(.nav-banner-expanded) .nav-banner-item:nth-child(2) {
    display: block;
    padding-left: var(--spacing-100);
    border-left: 1px solid currentcolor;
  }
}

@media (prefers-reduced-motion: reduce) {
  main .nav-banner {
    transition: none;
  }
}

/* stylelint-disable-next-line no-descending-specificity */
main .nav-banner a {
  color: inherit;
}

main .nav-banner.nav-banner-dark {
  color: var(--color-text);
}

/* images and icons */
p.img-wrapper {
  margin: 0;
  line-height: 0;
}

/* stylelint-disable-next-line no-descending-specificity */
img {
  display: inline-block;
  width: 100%;
  height: auto;
}

.icon-wrapper {
  line-height: 0;
}

/* stylelint-disable-next-line no-descending-specificity */
.icon img,
.icon svg {
  width: 1em;
  height: 1em;
  fill: currentcolor;
  color: currentcolor;
}

i.symbol {
  display: inline-block;
  position: relative;
  width: 1em;
  height: 1em;
  vertical-align: middle;
}

i.symbol::before,
i.symbol::after {
  content: '';
  position: absolute;
}

/* typography */
h1,
h2,
h3,
h4,
h5,
h6 {
  margin-top: 1.125em;
  margin-bottom: 0.25em;
  scroll-margin: 1em;
  font-family: var(--heading-font-family);
  font-weight: 300;
  line-height: var(--line-height-s);
  word-break: break-word;
}

h1 {
  font-size: var(--heading-size-xxxxl);
}

h2 {
  font-size: var(--heading-size-xl);
}

h3 {
  font-size: var(--heading-size-l);
}

h4 {
  font-size: var(--heading-size-m);
}

h5 {
  font-size: var(--heading-size-s);
}

h6 {
  font-size: var(--heading-size-xs);
}

/* stylelint-disable-next-line no-descending-specificity */
.eyebrow {
  margin-bottom: var(--spacing-60);
  color: var(--color-red);
  font-size: 11px;
  letter-spacing: var(--letter-spacing-m);
  text-transform: uppercase;
}

[data-eyebrow] {
  margin-top: 0;
}

/* Superscript styling for trademark symbols */
h1 sup {
  font-size: 0.4em;
}

strong {
  font-weight: var(--weight-medium);
}

p,
ol,
ul,
dl,
pre,
blockquote {
  margin-top: 0.75em;
  margin-bottom: 0.75em;
}

pre,
code,
kbd,
samp,
var {
  font-family: var(--code-font-family);
  font-size: var(--body-size-m);
}

pre {
  border-radius: var(--rounding-l);
  padding: var(--spacing-m);
  background-color: var(--layer-depth);
  overflow-x: auto;
}

pre::-webkit-scrollbar {
  height: 24px;
}

pre::-webkit-scrollbar-thumb {
  background-color: var(--color-gray-500);
  border: 8px solid var(--layer-depth);
  border-radius: 12px;
}

pre::-webkit-scrollbar-thumb:hover {
  background-color: var(--color-gray-600);
}

code,
kbd,
samp,
var {
  border-radius: var(--rounding-s);
  padding: 0 0.25em;
  background-color: var(--layer-depth);
}

/* links */
/* stylelint-disable no-descending-specificity */
a:any-link {
  color: var(--color-link);
  text-decoration: underline;
  transition: color 0.2s;
  word-break: break-word;
}

a:hover {
  color: var(--color-link-hover);
  text-decoration: underline;
}

a:focus {
  outline: var(--border-m) solid var(--color-link);
  outline-offset: var(--border-m);
}

/* buttons */
.button-wrapper {
  display: flex;
  flex-wrap: wrap;
  gap: 1ch var(--spacing-400);
  max-width: 100%;
}

.button-wrapper > a {
  width: max-content;
}

p + .button-wrapper {
  margin-top: var(--spacing-200);
}

a.button,
button.button {
  display: inline-block;
  max-width: 100%;
  border: 1px solid var(--color-link);
  border-radius: var(--rounding-s);
  padding: 17px 24px;
  background-color: var(--color-white);
  color: var(--color-link);
  font: inherit;
  font-size: 0.875rem;
  font-weight: normal;
  line-height: var(--line-height-s);
  text-align: center;
  text-decoration: none;
  text-transform: uppercase;
  transition: box-shadow 0.4s, border-color 0.4s, background-color 0.4s, color 0.4s;
  cursor: pointer;
}

a.button:hover,
button.button:hover,
button.button:focus {
  border-color: var(--color-red);
  background-color: var(--color-gray-100);
}

button.button:disabled,
button.button:disabled:hover,
button.button:disabled:focus {
  border-color: var(--color-gray-100);
  background-color: var(--color-gray-100);
  color: var(--color-gray-400);
  cursor: not-allowed;
}

a.button.emphasis,
button.button.emphasis {
  border-color: var(--color-link);
  background-color: var(--color-link);
  color: var(--color-white);
}

a.button.link,
button.button.link {
  padding-left: 0;
  padding-right: 0;
  border-color: transparent;
  background-color: transparent;
  color: var(--color-link);
  font-size: 0.875em;
  text-decoration: underline;
  text-underline-offset: var(--spacing-60);
  text-transform: none;
}

a.button.link:hover,
button.button.link:hover,
button.button.link:focus {
  box-shadow: none;
}

button.button.link:disabled,
button.button.link:disabled:hover,
button.button.link:disabled:focus {
  border-color: var(--color-gray-100);
  background-color: var(--color-background);
  color: var(--color-gray-400);
}

a.button.accent,
button.button.accent {
  border-color: var(--color-brand-secondary);
  color: var(--color-white);
  background-color: var(--color-brand-secondary);
}

button.button.close {
  width: 40px;
  height: 40px;
  border-color: transparent;
  border-radius: 50%;
  padding: 0.4em;
  background-color: transparent;
  color: currentcolor;
  line-height: 0;
}

button.button.close:hover,
button.button.close:focus {
  background-color: var(--color-shadow);
}

.default-content-wrapper .button.link {
  text-align: left;
  line-height: var(--line-height-xl);
}

@media (width >= 800px) {
  a.button,
  button.button {
    padding: 17px 36px;
  }
}

/* form elements */
input,
textarea,
select,
button {
  max-width: 100%;
  font: inherit;
  font-weight: bold;
  line-height: 30px;
  transition: border-color 0.2s;
}

input,
textarea,
select {
  width: 100%;
  border: 1px solid var(--color-gray-700);
  border-radius: var(--rounding-m);
  padding: var(--spacing-60) var(--spacing-100);
  background-color: var(--color-white);
  color: var(--color-text);
}

button,
fieldset {
  appearance: none;
  margin: 0;
  border: 0;
  padding: 0;
  background-color: transparent;
}

label {
  display: block;
  margin-bottom: 0.5em;
}

label,
legend {
  color: var(--color-charcoal);
  font-size: var(--body-size-xs);
}

input:focus,
textarea:focus,
select:focus,
button:focus {
  box-shadow: var(--shadow-100) 0 1px 1px inset,
    var(--shadow-200) 0 0 5px;
  outline: 0;
  border-color: currentcolor;
}

input[readonly]:focus,
textarea[readonly]:focus,
select[readonly]:focus {
  outline: 0;
}

input[type='checkbox'],
input[type='radio'] {
  width: unset;
}

/* page template */
.article main {
  color: var(--color-gray-900);
  font-size: var(--body-size-l);
}

.article main .default-content-wrapper {
  max-width: 800px;
}

.article main .default-content-wrapper h1,
.article main .default-content-wrapper h2,
.article main .default-content-wrapper h3,
.article main .default-content-wrapper h4,
.article main .default-content-wrapper h5,
.article main .default-content-wrapper h6 {
  color: var(--color-charcoal);
  font-family: var(--body-font-family);
}

.article main .default-content-wrapper h2 {
  font-size: var(--body-size-xxxl);
}

.article main .default-content-wrapper h3 {
  font-size: var(--body-size-xxl);
}

.article main .default-content-wrapper p {
  line-height: var(--line-height-xl);
}

/* page theme */
.text-center main .default-content-wrapper {
  text-align: center;
}

.text-center main .default-content-wrapper .button-wrapper {
  justify-content: center;
}

/* shared carousel functionality */
.carousel {
  position: relative;
  overflow: hidden;
  width: 100%;
}

.carousel > ul {
  list-style: none;
  display: flex;
  margin: 0;
  padding: 0;
  overflow: scroll clip;
  scroll-behavior: auto;
  scroll-snap-type: x mandatory;
}

.carousel > ul::-webkit-scrollbar {
  display: none;
}

.carousel ul > li {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  justify-content: center;
  scroll-snap-align: start;
  position: relative;
}

.carousel nav {
  position: absolute;
  inset: 0;
  pointer-events: none;
}

.carousel nav button {
  appearance: none;
  margin: 0;
  border: 0;
  padding: 0;
  background-color: transparent;
  box-shadow: none;
  pointer-events: auto;
}

.carousel nav button.nav-arrow {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 52px;
  height: 52px;
  border: 1px solid var(--color-gray-300);
  border-radius: var(--rounding-s);
  background-color: var(--color-charcoal);
  color: var(--color-white);
  text-align: center;
  cursor: pointer;
  z-index: 2;
}

.carousel nav button.nav-arrow::after {
  content: '';
  display: block;
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  transform-origin: 0 0;
  width: 14px;
  height: 14px;
  border: 3px solid transparent;
  border-top-color: currentcolor;
  border-right-color: currentcolor;
  border-radius: var(--rounding-s);
}

.carousel nav button.nav-arrow:disabled {
  opacity: 0.5;
  cursor: unset;
}

.carousel nav button.nav-arrow.nav-arrow-previous {
  left: 0;
}

.carousel nav button.nav-arrow.nav-arrow-previous::after {
  left: calc(50% + 3.5px);
  transform: rotate(-135deg) translate(-50%, -50%);
}

.carousel nav button.nav-arrow.nav-arrow-next {
  right: 0;
}

.carousel nav button.nav-arrow.nav-arrow-next::after {
  left: calc(50% - 3.5px);
  transform: rotate(45deg) translate(-50%, -50%);
}

.carousel nav [role='radiogroup'] {
  list-style: none;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--spacing-20);
  margin: 0;
  padding: 0;
}


body.fragment-preview-footer > header,
body.fragment-preview-footer > main {
  display: none;
}


body.fragment-preview-nav > footer,
body.fragment-preview-nav > main {
  display: none;
}


body.fragment-preview > header,
body.fragment-preview > footer,
body.fragment-preview > main > aside.nav-banner
{
  display: none;
}

body.fragment-preview, body.fragment-preview-nav, body.fragment-preview-footer {
  margin: 32px;
  padding: 32px;
  border: 1px solid var(--color-gray-900);
  border-radius: var(--rounding-l);
}

body.fragment-preview::before, body.fragment-preview-nav::before, body.fragment-preview-footer::before {
  content: 'Fragment Preview (to see in context, navigate to containing page)';
  display: block;
  margin-bottom: 16px;
  font-size: 16px;
  font-weight: bold;
}

/* suppress automatically opening consent banner for us */
/* stylelint-disable-next-line */
body.hide-consent-banner-for-us #CybotCookiebotDialog {
  visibility: hidden;
}

/* stylelint-disable-next-line */
#CybotCookiebotDialogNav ul li:has(#CybotCookiebotDialogNavAbout) {
  display: none;
}

/* corp template */

body.corp main .default-content-wrapper {
  --heading-font-family: var(--sans-serif-font-family);
  --body-font-family: var(--sans-serif-font-family);
}

body.corp main .default-content-wrapper h1 {
  font-size: var(--font-size-700);
}

body.corp main .default-content-wrapper h2 {
  font-size: var(--font-size-500);
}

/*
 * reCAPTCHA Enterprise badge — hidden globally. Google's Terms of Service
 * permit hiding the badge as long as attribution text is shown near every
 * form that uses reCAPTCHA. The required `.recaptcha-notice` block is
 * rendered inside the auth panel and the checkout form for that purpose.
 */
.grecaptcha-badge {
  visibility: hidden !important;
}

.recaptcha-notice {
  font-size: var(--font-size-100);
  color: #666;
  margin-top: 12px;
  line-height: 1.4;
}

.recaptcha-notice a {
  color: inherit;
  text-decoration: underline;
}

body.corp-no-toc main .default-content-wrapper {
  max-width: 800px;
  margin: 0 auto;
}

.consented .target-delay {
  animation: fadein 3.5s ease-in-out 0s 1 normal forwards;
}

.target-delay {
  animation: fadein 1s ease-in-out 0s 1 normal forwards;
}

@keyframes fadein {
  0% {
    opacity: 0;
  }

  90% {
    opacity: 0;
  }

  100% {
    opacity: 1;
  }
}
