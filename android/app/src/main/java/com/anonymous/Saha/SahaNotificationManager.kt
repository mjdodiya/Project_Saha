package com.anonymous.Saha

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat

class SahaNotificationManager(private val context: Context) {

  private val notificationManager =
    context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

  init {
    createNotificationChannels()
  }

  private fun createNotificationChannels() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      // 1. Foreground Service Channel (Low importance: silent, no disturbance)
      val serviceChannel = NotificationChannel(
        CHANNEL_SERVICE_ID,
        "SAHA Background Service",
        NotificationManager.IMPORTANCE_LOW,
      ).apply {
        description = "Indicates that SAHA is maintaining offline BLE connectivity"
        setShowBadge(false)
      }
      notificationManager.createNotificationChannel(serviceChannel)

      // 2. Chat Messages Channel (High importance: heads-up, sound, vibration)
      val messagesChannel = NotificationChannel(
        CHANNEL_MESSAGES_ID,
        "SAHA Messages",
        NotificationManager.IMPORTANCE_HIGH,
      ).apply {
        description = "Notifications for incoming messages from nearby peers"
        enableLights(true)
        enableVibration(true)
        setShowBadge(true)
      }
      notificationManager.createNotificationChannel(messagesChannel)
    }
  }

  fun createForegroundServiceNotification(statusText: String = "Listening for nearby peer messages"): Notification {
    val launchIntent = getAppLaunchIntent(null, null)
    val pendingIntent = PendingIntent.getActivity(
      context,
      SERVICE_NOTIFICATION_ID,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    return NotificationCompat.Builder(context, CHANNEL_SERVICE_ID)
      .setContentTitle("SAHA Mesh Active")
      .setContentText(statusText)
      .setSmallIcon(android.R.drawable.stat_notify_sync)
      .setOngoing(true)
      .setContentIntent(pendingIntent)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setCategory(NotificationCompat.CATEGORY_SERVICE)
      .build()
  }

  fun showIncomingMessageNotification(
    conversationId: String,
    senderId: String,
    messageText: String,
    displayName: String? = null,
  ) {
    val senderTitle = displayName ?: if (senderId.startsWith("SAHA-")) senderId else "Node $senderId"
    val launchIntent = getAppLaunchIntent(conversationId, senderTitle)

    // Unique request code per conversation
    val requestCode = conversationId.hashCode()
    val pendingIntent = PendingIntent.getActivity(
      context,
      requestCode,
      launchIntent,
      PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
    )

    val notification = NotificationCompat.Builder(context, CHANNEL_MESSAGES_ID)
      .setContentTitle(senderTitle)
      .setContentText(messageText)
      .setStyle(NotificationCompat.BigTextStyle().bigText(messageText))
      .setSmallIcon(android.R.drawable.ic_dialog_email)
      .setAutoCancel(true)
      .setContentIntent(pendingIntent)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setDefaults(NotificationCompat.DEFAULT_ALL)
      .build()

    // Notification ID derived from conversationId to stack per peer
    val notificationId = MESSAGE_NOTIFICATION_BASE_ID + Math.abs(conversationId.hashCode() % 100000)
    notificationManager.notify(notificationId, notification)
  }

  fun cancelConversationNotifications(conversationId: String) {
    val notificationId = MESSAGE_NOTIFICATION_BASE_ID + Math.abs(conversationId.hashCode() % 100000)
    notificationManager.cancel(notificationId)
  }

  private fun getAppLaunchIntent(conversationId: String?, displayName: String?): Intent {
    val packageName = context.packageName
    val launchIntent = context.packageManager.getLaunchIntentForPackage(packageName)
      ?: Intent(Intent.ACTION_MAIN).apply {
        setPackage(packageName)
        addCategory(Intent.CATEGORY_LAUNCHER)
      }

    launchIntent.flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP

    if (!conversationId.isNullOrEmpty()) {
      launchIntent.putExtra("deviceId", conversationId)
      launchIntent.putExtra("deviceName", displayName ?: conversationId)
      // Also provide standard deep link data uri for Expo Router
      val encodedName = Uri.encode(displayName ?: conversationId)
      launchIntent.data = Uri.parse("saha://chat?deviceId=$conversationId&deviceName=$encodedName")
    }

    return launchIntent
  }

  companion object {
    const val CHANNEL_SERVICE_ID = "saha_foreground_service_channel"
    const val CHANNEL_MESSAGES_ID = "saha_messages_channel"
    const val SERVICE_NOTIFICATION_ID = 9001
    private const val MESSAGE_NOTIFICATION_BASE_ID = 10000
  }
}

