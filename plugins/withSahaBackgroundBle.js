const { withAndroidManifest, withMainApplication } = require('@expo/config-plugins');

function withSahaBackgroundBle(config) {
  // 1. Configure AndroidManifest.xml
  config = withAndroidManifest(config, async (config) => {
    const manifest = config.modResults.manifest;

    // Ensure permissions array exists
    if (!manifest['uses-permission']) {
      manifest['uses-permission'] = [];
    }

    const requiredPermissions = [
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_CONNECTED_DEVICE',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.BLUETOOTH_CONNECT',
      'android.permission.BLUETOOTH_ADVERTISE',
      'android.permission.BLUETOOTH_SCAN',
    ];

    for (const permission of requiredPermissions) {
      const exists = manifest['uses-permission'].some(
        (item) => item.$?.['android:name'] === permission,
      );
      if (!exists) {
        manifest['uses-permission'].push({
          $: {
            'android:name': permission,
          },
        });
      }
    }

    // Ensure application element exists
    if (!manifest.application || manifest.application.length === 0) {
      manifest.application = [{}];
    }
    const app = manifest.application[0];
    if (!app.service) {
      app.service = [];
    }

    const serviceName = 'com.anonymous.Saha.SahaBleForegroundService';
    const serviceIndex = app.service.findIndex(
      (s) => s.$?.['android:name'] === serviceName || s.$?.['android:name'] === '.SahaBleForegroundService',
    );

    const serviceDefinition = {
      $: {
        'android:name': serviceName,
        'android:enabled': 'true',
        'android:exported': 'false',
        'android:foregroundServiceType': 'connectedDevice',
        'android:stopWithTask': 'false',
      },
    };

    if (serviceIndex >= 0) {
      app.service[serviceIndex] = serviceDefinition;
    } else {
      app.service.push(serviceDefinition);
    }

    return config;
  });

  // 2. Configure MainApplication.kt for prebuild survivability
  if (typeof withMainApplication === 'function') {
    config = withMainApplication(config, async (config) => {
      let contents = config.modResults.contents;
      if (!contents.includes('SahaBlePeripheralPackage()')) {
        if (contents.includes('PackageList(this).packages.apply {')) {
          contents = contents.replace(
            'PackageList(this).packages.apply {',
            'PackageList(this).packages.apply {\n          add(SahaBlePeripheralPackage())',
          );
        } else if (contents.includes('PackageList(this).packages')) {
          contents = contents.replace(
            'PackageList(this).packages',
            'PackageList(this).packages.apply { add(SahaBlePeripheralPackage()) }',
          );
        }
        config.modResults.contents = contents;
      }
      return config;
    });
  }

  return config;
}

module.exports = withSahaBackgroundBle;
