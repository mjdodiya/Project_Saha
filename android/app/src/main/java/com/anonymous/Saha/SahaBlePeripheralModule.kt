package com.anonymous.Saha

import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule
import org.json.JSONObject

class SahaBlePeripheralModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext),
  SahaBlePeripheralListener,
  SahaBleCentralListener {

  private val peripheralManager = SahaBlePeripheralManager.getInstance(reactContext)
  private val centralManager = SahaBleCentralManager.getInstance(reactContext)
  private val databaseHelper = SahaDatabaseHelper.getInstance(reactContext)

  init {
    peripheralManager.addListener(this)
    centralManager.addListener(this)
  }

  override fun getName() = MODULE_NAME

  override fun invalidate() {
    peripheralManager.removeListener(this)
    centralManager.removeListener(this)
    super.invalidate()
  }

  @ReactMethod
  fun addListener(@Suppress("UNUSED_PARAMETER") eventName: String) = Unit

  @ReactMethod
  fun removeListeners(@Suppress("UNUSED_PARAMETER") count: Double) = Unit

  @ReactMethod
  fun getNodeId(promise: Promise) = promise.resolve(peripheralManager.nodeId)

  @ReactMethod
  fun getPeripheralStatus(promise: Promise) = promise.resolve(statusMap())

  @ReactMethod
  fun startPeripheral(promise: Promise) {
    val success = peripheralManager.startPeripheral()
    if (success) {
      promise.resolve(statusMap())
    } else {
      promise.reject(
        "PERIPHERAL_START_FAILED",
        peripheralManager.errorMessage ?: "Failed to start SAHA peripheral",
      )
    }
  }

  @ReactMethod
  fun stopPeripheral(promise: Promise) {
    peripheralManager.stopPeripheral()
    promise.resolve(statusMap())
  }

  @ReactMethod
  fun sendNotification(payload: String, promise: Promise) {
    val queued = peripheralManager.sendNotification(payload)
    promise.resolve(queued)
  }

  // Foreground Service controls
  @ReactMethod
  fun startBackgroundService(promise: Promise) {
    try {
      SahaBleForegroundService.startService(reactContext)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("SERVICE_START_FAILED", e.message, e)
    }
  }

  @ReactMethod
  fun stopBackgroundService(promise: Promise) {
    try {
      SahaBleForegroundService.stopService(reactContext)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("SERVICE_STOP_FAILED", e.message, e)
    }
  }

  // Central BLE controls
  @ReactMethod
  fun connectCentral(deviceAddress: String, promise: Promise) {
    val success = centralManager.connect(deviceAddress)
    if (success) {
      promise.resolve(centralStatusMap())
    } else {
      promise.reject("CENTRAL_CONNECT_FAILED", "Unable to initiate connection to $deviceAddress")
    }
  }

  @ReactMethod
  fun disconnectCentral(promise: Promise) {
    centralManager.disconnect()
    promise.resolve(centralStatusMap())
  }

  @ReactMethod
  fun sendCentralMessage(payload: String, promise: Promise) {
    val sent = centralManager.sendMessage(payload)
    promise.resolve(sent)
  }

  @ReactMethod
  fun getCentralStatus(promise: Promise) {
    promise.resolve(centralStatusMap())
  }

  // State sync for notification suppression
  @ReactMethod
  fun setAppForegroundState(isForeground: Boolean, activeConversationId: String?) {
    peripheralManager.isAppInForeground = isForeground
    peripheralManager.activeConversationId = activeConversationId
    centralManager.isAppInForeground = isForeground
    centralManager.activeConversationId = activeConversationId
  }

  // Database / Message persistence
  @ReactMethod
  fun getStoredMessages(conversationId: String, promise: Promise) {
    val messages = databaseHelper.getMessages(conversationId)
    val array = Arguments.createArray()
    for (msg in messages) {
      val map = Arguments.createMap().apply {
        putString("id", msg.id)
        putString("conversationId", msg.conversationId)
        putString("senderId", msg.senderId)
        putString("receiverId", msg.receiverId)
        putString("content", msg.payload)
        putString("text", msg.payload)
        putDouble("timestamp", msg.timestamp.toDouble())
        putBoolean("isSelf", msg.isSelf)
        putString("status", msg.status)
      }
      array.pushMap(map)
    }
    promise.resolve(array)
  }

  @ReactMethod
  fun saveMessage(message: ReadableMap, promise: Promise) {
    val id = message.getString("id") ?: ""
    val conversationId = message.getString("conversationId") ?: ""
    val senderId = message.getString("senderId") ?: ""
    val receiverId = message.getString("receiverId") ?: ""
    val payload = message.getString("content") ?: message.getString("text") ?: ""
    val timestamp = if (message.hasKey("timestamp")) message.getDouble("timestamp").toLong() else System.currentTimeMillis()
    val isSelf = if (message.hasKey("isSelf")) message.getBoolean("isSelf") else false
    val status = message.getString("status") ?: "sent"

    val inserted = databaseHelper.insertMessage(
      id = id,
      conversationId = conversationId,
      senderId = senderId,
      receiverId = receiverId,
      payload = payload,
      timestamp = timestamp,
      isSelf = isSelf,
      status = status,
    )
    promise.resolve(inserted)
  }

  @ReactMethod
  fun getAllStoredConversations(promise: Promise) {
    val jsonString = databaseHelper.getAllConversationsJson()
    promise.resolve(jsonString)
  }

  @ReactMethod
  fun clearStoredMessages(conversationId: String, promise: Promise) {
    val deletedCount = databaseHelper.clearMessages(conversationId)
    promise.resolve(deletedCount)
  }

  // Listeners from Peripheral Manager
  override fun onPeripheralStateChanged(status: String, errorMessage: String?) {
    emit("onPeripheralStateChange", statusMap())
  }

  override fun onCentralConnected(deviceId: String, connected: Boolean) {
    emit(
      "onCentralConnected",
      Arguments.createMap().apply {
        putString("deviceId", deviceId)
        putBoolean("connected", connected)
      },
    )
  }

  override fun onDataReceived(deviceId: String, payload: String) {
    emitUnifiedMessage("peripheral", deviceId, payload)
    emit(
      "onDataReceived",
      Arguments.createMap().apply {
        putString("deviceId", deviceId)
        putString("payload", payload)
      },
    )
  }

  // Listeners from Central Manager
  override fun onCentralConnectionStateChanged(state: String, deviceId: String?, error: String?) {
    emit(
      "onCentralStateChange",
      Arguments.createMap().apply {
        putString("state", state)
        if (deviceId != null) putString("deviceId", deviceId) else putNull("deviceId")
        if (error != null) putString("error", error) else putNull("error")
        if (centralManager.peerIdentity != null) putString("peerIdentity", centralManager.peerIdentity) else putNull("peerIdentity")
      },
    )
  }

  override fun onCentralDataReceived(deviceId: String, payload: String) {
    emitUnifiedMessage("central", deviceId, payload)
    emit(
      "onCentralDataReceived",
      Arguments.createMap().apply {
        putString("deviceId", deviceId)
        putString("payload", payload)
      },
    )
  }

  private fun emitUnifiedMessage(source: String, deviceId: String, payload: String) {
    try {
      val json = JSONObject(payload)
      val type = json.optString("type")
      if (type == "message") {
        val id = json.optString("id")
        val senderId = json.optString("senderId", deviceId)
        val content = json.optString("payload")
        val timestamp = json.optLong("timestamp", System.currentTimeMillis() / 1000) * 1000
        val conversationId = if (source == "central") {
          centralManager.peerIdentity ?: senderId
        } else {
          senderId
        }

        val map = Arguments.createMap().apply {
          putString("source", source)
          putString("id", id)
          putString("conversationId", conversationId)
          putString("senderId", senderId)
          putString("receiverId", peripheralManager.nodeId)
          putString("content", content)
          putString("text", content)
          putDouble("timestamp", timestamp.toDouble())
          putBoolean("isSelf", false)
          putString("status", "received")
        }
        emit("onSahaMessageReceived", map)
      }
    } catch (_: Exception) {
      // Non-JSON or malformed payload, skip unified message emit
    }
  }

  private fun statusMap(): WritableMap = Arguments.createMap().apply {
    putString("status", peripheralManager.status)
    putString("nodeId", peripheralManager.nodeId)
    putString("advertisingName", peripheralManager.advertisingName)
    if (peripheralManager.errorMessage == null) {
      putNull("errorMessage")
    } else {
      putString("errorMessage", peripheralManager.errorMessage)
    }
  }

  private fun centralStatusMap(): WritableMap = Arguments.createMap().apply {
    putString("state", centralManager.connectionState)
    if (centralManager.connectedDeviceId == null) putNull("deviceId") else putString("deviceId", centralManager.connectedDeviceId)
    if (centralManager.peerIdentity == null) putNull("peerIdentity") else putString("peerIdentity", centralManager.peerIdentity)
  }

  private fun emit(eventName: String, payload: WritableMap) {
    if (reactContext.hasActiveReactInstance()) {
      reactContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(eventName, payload)
    }
  }

  companion object {
    const val MODULE_NAME = "SahaBlePeripheral"
  }
}
