package com.anonymous.Saha

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder

class SahaBleForegroundService : Service() {

  private lateinit var notificationManager: SahaNotificationManager
  private lateinit var peripheralManager: SahaBlePeripheralManager
  private lateinit var centralManager: SahaBleCentralManager

  override fun onCreate() {
    super.onCreate()
    notificationManager = SahaNotificationManager(this)
    peripheralManager = SahaBlePeripheralManager.getInstance(this)
    centralManager = SahaBleCentralManager.getInstance(this)

    startInForeground()
    // Auto-start peripheral when foreground service begins
    peripheralManager.startPeripheral()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    startInForeground()

    when (intent?.action) {
      ACTION_START -> {
        peripheralManager.startPeripheral()
      }
      ACTION_STOP -> {
        stopForegroundService()
        return START_NOT_STICKY
      }
      ACTION_CONNECT_CENTRAL -> {
        val deviceAddress = intent.getStringExtra(EXTRA_DEVICE_ADDRESS)
        if (!deviceAddress.isNullOrEmpty()) {
          centralManager.connect(deviceAddress)
        }
      }
      ACTION_DISCONNECT_CENTRAL -> {
        centralManager.disconnect()
      }
    }

    return START_STICKY
  }

  private fun startInForeground() {
    val notification = notificationManager.createForegroundServiceNotification()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(
          SahaNotificationManager.SERVICE_NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
        )
      } else {
        startForeground(
          SahaNotificationManager.SERVICE_NOTIFICATION_ID,
          notification,
          ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE,
        )
      }
    } else {
      startForeground(SahaNotificationManager.SERVICE_NOTIFICATION_ID, notification)
    }
  }

  private fun stopForegroundService() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    stopSelf()
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    super.onTaskRemoved(rootIntent)
    // When the user swipes the app out of the recents task list,
    // we continue running the foreground service to maintain BLE message reception.
  }

  override fun onDestroy() {
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  companion object {
    const val ACTION_START = "com.anonymous.Saha.ACTION_START"
    const val ACTION_STOP = "com.anonymous.Saha.ACTION_STOP"
    const val ACTION_CONNECT_CENTRAL = "com.anonymous.Saha.ACTION_CONNECT_CENTRAL"
    const val ACTION_DISCONNECT_CENTRAL = "com.anonymous.Saha.ACTION_DISCONNECT_CENTRAL"
    const val EXTRA_DEVICE_ADDRESS = "device_address"

    fun startService(context: Context) {
      val intent = Intent(context, SahaBleForegroundService::class.java).apply {
        action = ACTION_START
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }

    fun stopService(context: Context) {
      val intent = Intent(context, SahaBleForegroundService::class.java).apply {
        action = ACTION_STOP
      }
      context.startService(intent)
    }

    fun connectCentral(context: Context, deviceAddress: String) {
      val intent = Intent(context, SahaBleForegroundService::class.java).apply {
        action = ACTION_CONNECT_CENTRAL
        putExtra(EXTRA_DEVICE_ADDRESS, deviceAddress)
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        context.startForegroundService(intent)
      } else {
        context.startService(intent)
      }
    }

    fun disconnectCentral(context: Context) {
      val intent = Intent(context, SahaBleForegroundService::class.java).apply {
        action = ACTION_DISCONNECT_CENTRAL
      }
      context.startService(intent)
    }
  }
}

