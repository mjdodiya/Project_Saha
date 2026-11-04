package com.anonymous.Saha

import android.Manifest
import android.bluetooth.BluetoothAdapter
import android.bluetooth.BluetoothDevice
import android.bluetooth.BluetoothGatt
import android.bluetooth.BluetoothGattCharacteristic
import android.bluetooth.BluetoothGattDescriptor
import android.bluetooth.BluetoothGattServer
import android.bluetooth.BluetoothGattServerCallback
import android.bluetooth.BluetoothGattService
import android.bluetooth.BluetoothManager
import android.bluetooth.BluetoothProfile
import android.bluetooth.le.AdvertiseCallback
import android.bluetooth.le.AdvertiseData
import android.bluetooth.le.AdvertiseSettings
import android.bluetooth.le.BluetoothLeAdvertiser
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import android.os.ParcelUuid
import android.provider.Settings
import android.util.Base64
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.util.UUID

interface SahaBlePeripheralListener {
  fun onPeripheralStateChanged(status: String, errorMessage: String?)
  fun onCentralConnected(deviceId: String, connected: Boolean)
  fun onDataReceived(deviceId: String, payload: String)
}

class SahaBlePeripheralManager private constructor(private val context: Context) {

  private val lock = Any()
  private val bluetoothManager =
    context.getSystemService(Context.BLUETOOTH_SERVICE) as? BluetoothManager
  private val bluetoothAdapter: BluetoothAdapter?
    get() = bluetoothManager?.adapter

  val nodeId = createNodeId()
  val advertisingName = "SAHA-$nodeId"

  private val connectedCentrals = mutableMapOf<String, BluetoothDevice>()
  private var advertiser: BluetoothLeAdvertiser? = null
  private var gattServer: BluetoothGattServer? = null
  private var txCharacteristic: BluetoothGattCharacteristic? = null

  var isAdvertising = false
    private set
  var status = STATUS_STOPPED
    private set
  var errorMessage: String? = null
    private set

  private val listeners = mutableSetOf<SahaBlePeripheralListener>()
  private val notificationManager = SahaNotificationManager(context)
  private val databaseHelper = SahaDatabaseHelper.getInstance(context)

  var isAppInForeground: Boolean = true
  var activeConversationId: String? = null

  fun addListener(listener: SahaBlePeripheralListener) {
    synchronized(lock) {
      listeners.add(listener)
    }
  }

  fun removeListener(listener: SahaBlePeripheralListener) {
    synchronized(lock) {
      listeners.remove(listener)
    }
  }

  fun startPeripheral(): Boolean {
    synchronized(lock) {
      if (!hasPermissions()) {
        fail(STATUS_ADVERTISING_FAILED, "Bluetooth advertise/connect permission is not granted")
        return false
      }
      val adapter = bluetoothAdapter
      if (adapter == null) {
        fail(STATUS_UNAVAILABLE, "Bluetooth is not supported on this device")
        return false
      }
      if (!adapter.isEnabled) {
        fail(STATUS_BLUETOOTH_OFF, "Bluetooth is turned off")
        return false
      }
      if (isAdvertising && gattServer != null) {
        return true
      }

      status = STATUS_INITIALIZING
      errorMessage = null
      notifyStateChanged()

      try {
        val server = bluetoothManager?.openGattServer(context, gattServerCallback)
          ?: throw IllegalStateException("Unable to open the Bluetooth GATT server")
        gattServer = server
        addSahaService(server)

        val leAdvertiser = adapter.bluetoothLeAdvertiser
          ?: throw IllegalStateException("BLE advertising is not supported on this device")
        advertiser = leAdvertiser
        leAdvertiser.startAdvertising(advertiseSettings(), advertiseData(), advertiseCallback)
        return true
      } catch (error: Exception) {
        cleanupPeripheral()
        fail(STATUS_ADVERTISING_FAILED, error.message ?: "Unable to start SAHA peripheral")
        return false
      }
    }
  }

  fun stopPeripheral() {
    synchronized(lock) {
      cleanupPeripheral()
      status = STATUS_STOPPED
      errorMessage = null
      notifyStateChanged()
    }
  }

  fun sendNotification(payload: String): Boolean {
    synchronized(lock) {
      if (!hasConnectPermission()) return false
      if (bluetoothAdapter?.isEnabled != true) return false
      val server = gattServer
      val tx = txCharacteristic
      if (server == null || tx == null || connectedCentrals.isEmpty()) {
        return false
      }

      tx.value = encodeTransportPayload(payload)
      return connectedCentrals.values.toList().fold(false) { sent, central ->
        server.notifyCharacteristicChanged(central, tx, false) || sent
      }
    }
  }

  private fun addSahaService(server: BluetoothGattServer) {
    val identity = BluetoothGattCharacteristic(
      SahaBleConfig.identityCharacteristicUuid,
      BluetoothGattCharacteristic.PROPERTY_READ,
      BluetoothGattCharacteristic.PERMISSION_READ,
    )
    val rx = BluetoothGattCharacteristic(
      SahaBleConfig.rxCharacteristicUuid,
      BluetoothGattCharacteristic.PROPERTY_WRITE or BluetoothGattCharacteristic.PROPERTY_WRITE_NO_RESPONSE,
      BluetoothGattCharacteristic.PERMISSION_WRITE,
    )
    val tx = BluetoothGattCharacteristic(
      SahaBleConfig.txCharacteristicUuid,
      BluetoothGattCharacteristic.PROPERTY_NOTIFY,
      BluetoothGattCharacteristic.PERMISSION_READ,
    )
    tx.addDescriptor(
      BluetoothGattDescriptor(
        SahaBleConfig.clientCharacteristicConfigurationUuid,
        BluetoothGattDescriptor.PERMISSION_READ or BluetoothGattDescriptor.PERMISSION_WRITE,
      ),
    )
    val service = BluetoothGattService(
      SahaBleConfig.serviceUuid,
      BluetoothGattService.SERVICE_TYPE_PRIMARY,
    ).apply {
      addCharacteristic(identity)
      addCharacteristic(rx)
      addCharacteristic(tx)
    }
    check(server.addService(service)) { "Unable to register SAHA GATT service" }
    txCharacteristic = tx
  }

  private val gattServerCallback = object : BluetoothGattServerCallback() {
    override fun onConnectionStateChange(device: BluetoothDevice, statusCode: Int, newState: Int) {
      synchronized(lock) {
        if (newState == BluetoothProfile.STATE_CONNECTED) {
          connectedCentrals[device.address] = device
          status = STATUS_CONNECTED
        } else {
          connectedCentrals.remove(device.address)
          status = if (isAdvertising) STATUS_ADVERTISING else STATUS_STOPPED
        }
        notifyCentralConnected(device.address, newState == BluetoothProfile.STATE_CONNECTED)
        notifyStateChanged()
      }
    }

    override fun onCharacteristicReadRequest(
      device: BluetoothDevice,
      requestId: Int,
      offset: Int,
      characteristic: BluetoothGattCharacteristic,
    ) {
      if (characteristic.uuid != SahaBleConfig.identityCharacteristicUuid) {
        gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, offset, null)
        return
      }
      val value = encodeTransportPayload(advertisingName)
      val response = if (offset <= value.size) value.copyOfRange(offset, value.size) else byteArrayOf()
      gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, response)
    }

    override fun onCharacteristicWriteRequest(
      device: BluetoothDevice,
      requestId: Int,
      characteristic: BluetoothGattCharacteristic,
      preparedWrite: Boolean,
      responseNeeded: Boolean,
      offset: Int,
      value: ByteArray,
    ) {
      if (characteristic.uuid != SahaBleConfig.rxCharacteristicUuid || preparedWrite || offset != 0) {
        if (responseNeeded) gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, offset, null)
        return
      }
      if (responseNeeded) gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, null)
      val payload = decodeTransportPayload(value)

      handleIncomingPayload(device.address, payload)
      createProtocolPong(payload)?.let(::notifyCentrals)
    }

    override fun onDescriptorWriteRequest(
      device: BluetoothDevice,
      requestId: Int,
      descriptor: BluetoothGattDescriptor,
      preparedWrite: Boolean,
      responseNeeded: Boolean,
      offset: Int,
      value: ByteArray,
    ) {
      val isTxCccd = descriptor.uuid == SahaBleConfig.clientCharacteristicConfigurationUuid &&
        descriptor.characteristic.uuid == SahaBleConfig.txCharacteristicUuid
      if (isTxCccd && !preparedWrite && offset == 0) {
        descriptor.value = value
        if (responseNeeded) gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_SUCCESS, offset, value)
      } else if (responseNeeded) {
        gattServer?.sendResponse(device, requestId, BluetoothGatt.GATT_REQUEST_NOT_SUPPORTED, offset, null)
      }
    }
  }

  private fun handleIncomingPayload(deviceAddress: String, payload: String) {
    try {
      val json = JSONObject(payload)
      val type = json.optString("type")
      if (type == "message") {
        val id = json.optString("id")
        val senderId = json.optString("senderId")
        val messagePayload = json.optString("payload")
        val timestamp = json.optLong("timestamp", System.currentTimeMillis() / 1000) * 1000

        val conversationId = senderId.ifEmpty { deviceAddress }

        // 1. Persist to SQLite
        databaseHelper.insertMessage(
          id = id,
          conversationId = conversationId,
          senderId = senderId,
          receiverId = nodeId,
          payload = messagePayload,
          timestamp = timestamp,
          isSelf = false,
          status = "received",
        )

        // 2. Trigger notification if app is backgrounded or not viewing this conversation
        val isViewingThisChat = isAppInForeground && (activeConversationId == conversationId || activeConversationId == senderId)
        if (!isViewingThisChat) {
          notificationManager.showIncomingMessageNotification(
            conversationId = conversationId,
            senderId = senderId,
            messageText = messagePayload,
          )
        }
      }
    } catch (_: Exception) {
      // Protocol parse warning; still dispatch raw payload
    }

    notifyDataReceived(deviceAddress, payload)
  }

  private val advertiseCallback = object : AdvertiseCallback() {
    override fun onStartSuccess(settingsInEffect: AdvertiseSettings) {
      synchronized(lock) {
        isAdvertising = true
        status = if (connectedCentrals.isEmpty()) STATUS_ADVERTISING else STATUS_CONNECTED
        errorMessage = null
        notifyStateChanged()
      }
    }

    override fun onStartFailure(errorCode: Int) {
      synchronized(lock) {
        cleanupPeripheral()
        fail(STATUS_ADVERTISING_FAILED, "BLE advertising failed (code $errorCode)")
      }
    }
  }

  private fun cleanupPeripheral() {
    if (hasAdvertisePermission()) advertiser?.stopAdvertising(advertiseCallback)
    advertiser = null
    gattServer?.close()
    gattServer = null
    txCharacteristic = null
    connectedCentrals.clear()
    isAdvertising = false
  }

  private fun notifyCentrals(payload: String): Boolean {
    val server = gattServer ?: return false
    val tx = txCharacteristic ?: return false
    tx.value = encodeTransportPayload(payload)
    return connectedCentrals.values.toList().fold(false) { sent, central ->
      server.notifyCharacteristicChanged(central, tx, false) || sent
    }
  }

  private fun advertiseSettings() = AdvertiseSettings.Builder()
    .setAdvertiseMode(AdvertiseSettings.ADVERTISE_MODE_LOW_LATENCY)
    .setConnectable(true)
    .setTxPowerLevel(AdvertiseSettings.ADVERTISE_TX_POWER_HIGH)
    .build()

  private fun advertiseData() = AdvertiseData.Builder()
    .addServiceUuid(ParcelUuid(SahaBleConfig.serviceUuid))
    .setIncludeDeviceName(false)
    .build()

  private fun notifyStateChanged() {
    synchronized(lock) {
      listeners.forEach { it.onPeripheralStateChanged(status, errorMessage) }
    }
  }

  private fun notifyCentralConnected(deviceId: String, connected: Boolean) {
    synchronized(lock) {
      listeners.forEach { it.onCentralConnected(deviceId, connected) }
    }
  }

  private fun notifyDataReceived(deviceId: String, payload: String) {
    synchronized(lock) {
      listeners.forEach { it.onDataReceived(deviceId, payload) }
    }
  }

  private fun fail(nextStatus: String, message: String) {
    status = nextStatus
    errorMessage = message
    notifyStateChanged()
  }

  fun hasPermissions() = hasAdvertisePermission() && hasConnectPermission()

  fun hasAdvertisePermission() = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
    context.checkSelfPermission(Manifest.permission.BLUETOOTH_ADVERTISE) == PackageManager.PERMISSION_GRANTED

  fun hasConnectPermission() = Build.VERSION.SDK_INT < Build.VERSION_CODES.S ||
    context.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED

  private fun createNodeId(): String {
    val androidId = Settings.Secure.getString(context.contentResolver, Settings.Secure.ANDROID_ID)
      ?: UUID.randomUUID().toString()
    return androidId.takeLast(4).uppercase()
  }

  private fun encodeTransportPayload(payload: String): ByteArray =
    Base64.encode(payload.toByteArray(StandardCharsets.UTF_8), Base64.NO_WRAP)

  private fun decodeTransportPayload(value: ByteArray): String = try {
    String(Base64.decode(value, Base64.DEFAULT), StandardCharsets.UTF_8)
  } catch (_: IllegalArgumentException) {
    String(value, StandardCharsets.UTF_8)
  }

  private fun createProtocolPong(payload: String): String? = try {
    val message = JSONObject(payload)
    if (message.optString("type") != "ping") null
    else {
      val id = message.optString("id")
      if (id.isEmpty()) null
      else JSONObject().put("type", "pong").put("id", id).toString()
    }
  } catch (_: Exception) {
    null
  }

  companion object {
    const val STATUS_STOPPED = "Stopped"
    const val STATUS_INITIALIZING = "Initializing"
    const val STATUS_ADVERTISING = "Advertising"
    const val STATUS_ADVERTISING_FAILED = "Advertising Failed"
    const val STATUS_CONNECTED = "Connected"
    const val STATUS_BLUETOOTH_OFF = "Bluetooth Off"
    const val STATUS_UNAVAILABLE = "Unavailable"

    @Volatile
    private var instance: SahaBlePeripheralManager? = null

    fun getInstance(context: Context): SahaBlePeripheralManager =
      instance ?: synchronized(this) {
        instance ?: SahaBlePeripheralManager(context.applicationContext).also { instance = it }
      }
  }
}

