package com.anonymous.Saha

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCallback
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.util.Base64
import org.json.JSONObject
import java.nio.charset.StandardCharsets

interface SahaBleCentralListener {
  fun onCentralConnectionStateChanged(state: String, deviceId: String?, error: String?)
  fun onCentralDataReceived(deviceId: String, payload: String)
}

class SahaBleCentralManager private constructor(private val context: Context) {

  private val lock = Any()
  private val bluetoothManager =
    context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
  private val bluetoothAdapter: BluetoothAdapter?
    get() = bluetoothManager?.adapter

  private var activeGatt: BluetoothGatt? = null
  var connectedDeviceId: String? = null
    private set
  var peerIdentity: String? = null
    private set
  var connectionState: String = STATE_DISCONNECTED
    private set

  private val listeners = mutableSetOf<SahaBleCentralListener>()
  private val notificationManager = SahaNotificationManager(context)
  private val databaseHelper = SahaDatabaseHelper.getInstance(context)

  var isAppInForeground: Boolean = true
  var activeConversationId: String? = null

  fun addListener(listener: SahaBleCentralListener) {
    synchronized(lock) { listeners.add(listener) }
  }

  fun removeListener(listener: SahaBleCentralListener) {
    synchronized(lock) { listeners.remove(listener) }
  }

  fun connect(deviceAddress: String): Boolean {
    synchronized(lock) {
      if (!hasConnectPermission()) {
        notifyStateChanged(STATE_ERROR, deviceAddress, "Bluetooth connect permission denied")
        return false
      }
      val adapter = bluetoothAdapter ?: return false
      if (!adapter.isEnabled) {
        notifyStateChanged(STATE_ERROR, deviceAddress, "Bluetooth is disabled")
        return false
      }

      // If already connected to this device, ignore
      if (activeGatt != null && connectedDeviceId == deviceAddress && connectionState == STATE_CONNECTED) {
        return true
      }

      disconnect()

      try {
        val device: BluetoothDevice = adapter.getRemoteDevice(deviceAddress)
        connectionState = STATE_CONNECTING
        connectedDeviceId = deviceAddress
        notifyStateChanged(STATE_CONNECTING, deviceAddress, null)

        activeGatt = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
          device.connectGatt(context, false, gattCallback, BluetoothDevice.TRANSPORT_LE)
        } else {
          device.connectGatt(context, false, gattCallback)
        }
        return true
      } catch (e: Exception) {
        connectionState = STATE_ERROR
        notifyStateChanged(STATE_ERROR, deviceAddress, e.message)
        return false
      }
    }
  }

  fun disconnect() {
    synchronized(lock) {
      val gatt = activeGatt
      activeGatt = null
      val deviceId = connectedDeviceId
      connectedDeviceId = null
      peerIdentity = null
      connectionState = STATE_DISCONNECTED

      if (gatt != null && hasConnectPermission()) {
        try {
          gatt.disconnect()
          gatt.close()
        } catch (_: Exception) {
          // Ignore gatt cleanup errors
        }
      }
      if (deviceId != null) {
        notifyStateChanged(STATE_DISCONNECTED, deviceId, null)
      }
    }
  }

  fun sendMessage(messagePayload: String): Boolean {
    synchronized(lock) {
      val gatt = activeGatt ?: return false
      if (connectionState != STATE_CONNECTED || !hasConnectPermission()) return false

      val service = gatt.getService(SahaBleConfig.serviceUuid) ?: return false
      val rxChar = service.getCharacteristic(SahaBleConfig.rxCharacteristicUuid) ?: return false

      val encoded = encodeTransportPayload(messagePayload)
      rxChar.value = encoded

      val success = gatt.writeCharacteristic(rxChar)
      return success
    }
  }

  private val gattCallback = object : BluetoothGattCallback() {
    override fun onConnectionStateChange(gatt: BluetoothGatt, status: Int, newState: Int) {
      synchronized(lock) {
        val deviceAddress = gatt.device.address
        if (newState == BluetoothProfile.STATE_CONNECTED && status == BluetoothGatt.GATT_SUCCESS) {
          connectionState = STATE_DISCOVERING
          notifyStateChanged(STATE_DISCOVERING, deviceAddress, null)

          if (hasConnectPermission()) {
            gatt.requestMtu(185)
            gatt.discoverServices()
          }
        } else {
          connectionState = STATE_DISCONNECTED
          connectedDeviceId = null
          peerIdentity = null
          try {
            gatt.close()
          } catch (_: Exception) {}
          activeGatt = null
          notifyStateChanged(STATE_DISCONNECTED, deviceAddress, if (status != 0) "Disconnected (code $status)" else null)
        }
      }
    }

    override fun onServicesDiscovered(gatt: BluetoothGatt, status: Int) {
      synchronized(lock) {
        val deviceAddress = gatt.device.address
        if (status != BluetoothGatt.GATT_SUCCESS) {
          connectionState = STATE_ERROR
          notifyStateChanged(STATE_ERROR, deviceAddress, "Service discovery failed: $status")
          return
        }

        val sahaService = gatt.getService(SahaBleConfig.serviceUuid)
        if (sahaService == null) {
          connectionState = STATE_ERROR
          notifyStateChanged(STATE_ERROR, deviceAddress, "SAHA GATT service not found on peer")
          return
        }

        // 1. Read identity characteristic
        val identityChar = sahaService.getCharacteristic(SahaBleConfig.identityCharacteristicUuid)
        if (identityChar != null && hasConnectPermission()) {
          gatt.readCharacteristic(identityChar)
        }

        // 2. Subscribe to TX notifications
        val txChar = sahaService.getCharacteristic(SahaBleConfig.txCharacteristicUuid)
        if (txChar != null && hasConnectPermission()) {
          gatt.setCharacteristicNotification(txChar, true)
          val cccd = txChar.getDescriptor(SahaBleConfig.clientCharacteristicConfigurationUuid)
          if (cccd != null) {
            cccd.value = BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE
            gatt.writeDescriptor(cccd)
          }
        }

        connectionState = STATE_CONNECTED
        notifyStateChanged(STATE_CONNECTED, deviceAddress, null)
      }
    }

    override fun onCharacteristicRead(
      gatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      status: Int,
    ) {
      if (status == BluetoothGatt.GATT_SUCCESS && characteristic.uuid == SahaBleConfig.identityCharacteristicUuid) {
        val identity = decodeTransportPayload(characteristic.value)
        synchronized(lock) {
          peerIdentity = identity
        }
      }
    }

    @Deprecated("Deprecated in Java for API 33")
    override fun onCharacteristicChanged(
      gatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
    ) {
      handleCharacteristicNotification(gatt, characteristic.uuid, characteristic.value)
    }

    // API 33+ callback signature
    override fun onCharacteristicChanged(
      gatt: BluetoothGatt,
      characteristic: BluetoothGattCharacteristic,
      value: ByteArray,
    ) {
      handleCharacteristicNotification(gatt, characteristic.uuid, value)
    }

    private fun handleCharacteristicNotification(
      gatt: BluetoothGatt,
      uuid: java.util.UUID,
      value: ByteArray,
    ) {
      if (uuid != SahaBleConfig.txCharacteristicUuid) return
      val payload = decodeTransportPayload(value)
      val deviceAddress = gatt.device.address

      try {
        val json = JSONObject(payload)
        val type = json.optString("type")
        if (type == "message") {
          val id = json.optString("id")
          val senderId = json.optString("senderId")
          val messageText = json.optString("payload")
          val timestamp = json.optLong("timestamp", System.currentTimeMillis() / 1000) * 1000

          val conversationId = peerIdentity ?: senderId.ifEmpty { deviceAddress }

          // 1. Save to SQLite
          databaseHelper.insertMessage(
            id = id,
            conversationId = conversationId,
            senderId = senderId,
            receiverId = "local",
            payload = messageText,
            timestamp = timestamp,
            isSelf = false,
            status = "received",
          )

          // 2. Notify if app is in background or not currently active in this conversation
          val isViewingThisChat = isAppInForeground &&
            (activeConversationId == conversationId || activeConversationId == senderId)
          if (!isViewingThisChat) {
            notificationManager.showIncomingMessageNotification(
              conversationId = conversationId,
              senderId = senderId,
              messageText = messageText,
              displayName = peerIdentity,
            )
          }
        }
      } catch (_: Exception) {}

      notifyDataReceived(deviceAddress, payload)
    }
  }

  private fun notifyStateChanged(state: String, deviceId: String?, error: String?) {
    synchronized(lock) {
      listeners.forEach { it.onCentralConnectionStateChanged(state, deviceId, error) }
    }
  }

  private fun notifyDataReceived(deviceId: String, payload: String) {
    synchronized(lock) {
      listeners.forEach { it.onCentralDataReceived(deviceId, payload) }
    }
  }

  private fun hasConnectPermission() = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
    context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

  private fun encodeTransportPayload(payload: String): ByteArray =
    Base64.encode(payload.toByteArray(StandardCharsets.UTF_8), Base64.NO_WRAP)

  private fun decodeTransportPayload(value: ByteArray): String = try {
    String(Base64.decode(value, Base64.DEFAULT), StandardCharsets.UTF_8)
  } catch (_: IllegalArgumentException) {
    String(value, StandardCharsets.UTF_8)
  }

  companion object {
    const val STATE_DISCONNECTED = "disconnected"
    const val STATE_CONNECTING = "connecting"
    const val STATE_DISCOVERING = "discovering"
    const val STATE_CONNECTED = "connected"
    const val STATE_ERROR = "error"

    @Volatile
    private var instance: SahaBleCentralManager? = null

    fun getInstance(context: Context): SahaBleCentralManager =
      instance ?: synchronized(this) {
        instance ?: SahaBleCentralManager(context.applicationContext).also { instance = it }
      }
  }
}

