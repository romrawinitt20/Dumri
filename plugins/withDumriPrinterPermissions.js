const fs = require('fs');
const path = require('path');
const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');

/**
 * DUMRI Expo Config Plugin: Store-Safe Printer & Local Network Discovery Permissions
 *
 * Solves all Android 9–15 production blockers without hurting non-printer users:
 *  1. Android 11+ <queries> for `rawbt:` scheme, RawBT package, and Sunmi Print Service
 *     so Linking.canOpenURL('rawbt:...') works reliably.
 *  2. Optional hardware features (android:required="false") for USB Host & Bluetooth
 *     so Google Play never filters out phones/tablets lacking USB-OTG.
 *  3. Android 12+ BLUETOOTH_SCAN with `neverForLocation` flag + legacy maxSdkVersion="30"
 *     for older Sunmi V2 (Android 7–11) devices.
 *  4. Scoped Network Security Config (`@xml/dumri_network_security_config`): enforces HTTPS
 *     on all public internet traffic while allowing cleartext strictly for localhost / .local
 *     shop print bridges.
 */

const NETWORK_SECURITY_XML = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="true">localhost</domain>
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">10.0.2.2</domain>
    <domain includeSubdomains="true">local</domain>
  </domain-config>
</network-security-config>
`;

function ensureUsesPermission(manifest, name, extraAttrs = {}) {
  manifest['uses-permission'] = manifest['uses-permission'] || [];
  const existing = manifest['uses-permission'].find(
    (item) => item?.$?.['android:name'] === name
  );
  if (existing) {
    Object.assign(existing.$, extraAttrs);
  } else {
    manifest['uses-permission'].push({
      $: { 'android:name': name, ...extraAttrs },
    });
  }
}

function ensureUsesFeature(manifest, name, required = false) {
  manifest['uses-feature'] = manifest['uses-feature'] || [];
  const existing = manifest['uses-feature'].find(
    (item) => item?.$?.['android:name'] === name
  );
  const reqVal = required ? 'true' : 'false';
  if (existing) {
    existing.$['android:required'] = reqVal;
  } else {
    manifest['uses-feature'].push({
      $: { 'android:name': name, 'android:required': reqVal },
    });
  }
}

function withDumriPrinterManifest(config) {
  return withAndroidManifest(config, (mod) => {
    const manifest = mod.modResults.manifest;

    // 1. Android 12+ Bluetooth Scan (neverForLocation = Play Store safe) + legacy Android <= 11
    ensureUsesPermission(manifest, 'android.permission.BLUETOOTH_SCAN', {
      'android:usesPermissionFlags': 'neverForLocation',
    });
    ensureUsesPermission(manifest, 'android.permission.BLUETOOTH_CONNECT');
    ensureUsesPermission(manifest, 'android.permission.BLUETOOTH', {
      'android:maxSdkVersion': '30',
    });
    ensureUsesPermission(manifest, 'android.permission.BLUETOOTH_ADMIN', {
      'android:maxSdkVersion': '30',
    });
    ensureUsesPermission(manifest, 'android.permission.NEARBY_WIFI_DEVICES', {
      'android:usesPermissionFlags': 'neverForLocation',
    });
    ensureUsesPermission(manifest, 'android.permission.ACCESS_WIFI_STATE');
    ensureUsesPermission(manifest, 'android.permission.ACCESS_NETWORK_STATE');
    ensureUsesPermission(manifest, 'android.permission.CHANGE_WIFI_MULTICAST_STATE');

    // 2. Declare USB-OTG & Bluetooth as strictly OPTIONAL hardware features
    ensureUsesFeature(manifest, 'android.hardware.usb.host', false);
    ensureUsesFeature(manifest, 'android.hardware.bluetooth', false);

    // 3. Android 11+ Package Visibility <queries> for RawBT & Sunmi Print Service
    manifest.queries = manifest.queries || [{}];
    const queriesNode = manifest.queries[0];
    queriesNode.intent = queriesNode.intent || [];
    const hasRawBtIntent = queriesNode.intent.some((i) =>
      (i.data || []).some((d) => d?.$?.['android:scheme'] === 'rawbt')
    );
    if (!hasRawBtIntent) {
      queriesNode.intent.push({
        action: [{ $: { 'android:name': 'android.intent.action.VIEW' } }],
        data: [{ $: { 'android:scheme': 'rawbt' } }],
      });
    }

    queriesNode.package = queriesNode.package || [];
    for (const pkgName of ['ru.a402d.rawbtprinter', 'woyou.aidlservice.jiuiv5']) {
      if (!queriesNode.package.some((p) => p?.$?.['android:name'] === pkgName)) {
        queriesNode.package.push({ $: { 'android:name': pkgName } });
      }
    }

    // 4. Attach scoped Network Security Config on <application>
    const appNode = (manifest.application || [])[0];
    if (appNode && appNode.$) {
      appNode.$['android:networkSecurityConfig'] = '@xml/dumri_network_security_config';
    }

    return mod;
  });
}

function withDumriNetworkSecurityXml(config) {
  return withDangerousMod(config, [
    'android',
    async (mod) => {
      const xmlDir = path.join(
        mod.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'res',
        'xml'
      );
      fs.mkdirSync(xmlDir, { recursive: true });
      fs.writeFileSync(
        path.join(xmlDir, 'dumri_network_security_config.xml'),
        NETWORK_SECURITY_XML,
        'utf8'
      );
      return mod;
    },
  ]);
}

module.exports = function withDumriPrinterPermissions(config) {
  config = withDumriPrinterManifest(config);
  config = withDumriNetworkSecurityXml(config);
  return config;
};
