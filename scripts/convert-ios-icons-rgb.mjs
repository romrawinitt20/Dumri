#!/usr/bin/env node
/**
 * Converts all 8 DUMRI 1024x1024 app icons from RGBA (colorType=6) to 24-bit opaque RGB (colorType=2)
 * as required by Apple App Store Connect (ITMS-90717), and exports App Store Connect ready copies
 * into `ios-store-assets/`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');

const { decodePngRgba, encodePngRgb } = require('../plugins/withDumriMourningIcon.js');

const ICON_TARGETS = [
  {
    src: 'assets/icon.png',
    bg: '#FACC15',
    storeCopy: 'ios-store-assets/dumri-customer-icon-1024x1024.png',
  },
  {
    src: 'assets/variants/rider/icon.png',
    bg: '#FFFFFF',
    storeCopy: 'ios-store-assets/dumri-rider-icon-1024x1024.png',
  },
  {
    src: 'assets/variants/merchant/icon.png',
    bg: '#0B192C',
    storeCopy: 'ios-store-assets/dumri-merchant-icon-1024x1024.png',
  },
  {
    src: 'assets/variants/admin/icon.png',
    bg: '#0B192C',
    storeCopy: 'ios-store-assets/dumri-admin-icon-1024x1024.png',
  },
  {
    src: 'assets/mourning/customer/icon.png',
    bg: '#111111',
    storeCopy: 'ios-store-assets/mourning/dumri-customer-mourning-icon-1024x1024.png',
  },
  {
    src: 'assets/mourning/rider/icon.png',
    bg: '#FFFFFF',
    storeCopy: 'ios-store-assets/mourning/dumri-rider-mourning-icon-1024x1024.png',
  },
  {
    src: 'assets/mourning/merchant/icon.png',
    bg: '#111111',
    storeCopy: 'ios-store-assets/mourning/dumri-merchant-mourning-icon-1024x1024.png',
  },
  {
    src: 'assets/mourning/admin/icon.png',
    bg: '#111111',
    storeCopy: 'ios-store-assets/mourning/dumri-admin-mourning-icon-1024x1024.png',
  },
];

for (const item of ICON_TARGETS) {
  const absSrc = path.join(ROOT, item.src);
  const { width, height, rgba } = decodePngRgba(absSrc);
  if (width !== 1024 || height !== 1024) {
    throw new Error(`Expected 1024x1024 for ${item.src}, got ${width}x${height}`);
  }
  const rgbPng = encodePngRgb(width, height, rgba, item.bg);
  fs.writeFileSync(absSrc, rgbPng);

  const absCopy = path.join(ROOT, item.storeCopy);
  fs.mkdirSync(path.dirname(absCopy), { recursive: true });
  fs.writeFileSync(absCopy, rgbPng);
  console.log(`[iOS 24-bit RGB] ${item.src} -> ${item.storeCopy} (${rgbPng.length} bytes, colorType=${rgbPng[25]})`);
}
