package com.anonymous.Saha

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

data class SahaStoredMessage(
  val id: String,
  val conversationId: String,
  val senderId: String,
  val receiverId: String,
  val payload: String,
  val timestamp: Long,
  val isSelf: Boolean,
  val status: String,
)

class SahaDatabaseHelper private constructor(context: Context) :
  SQLiteOpenHelper(context.applicationContext, DATABASE_NAME, null, DATABASE_VERSION) {

  override fun onCreate(db: SQLiteDatabase) {
    db.execSQL(
      """
      CREATE TABLE IF NOT EXISTS messages (
        id TEXT PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        sender_id TEXT NOT NULL,
        receiver_id TEXT NOT NULL,
        payload TEXT NOT NULL,
        timestamp INTEGER NOT NULL,
        is_self INTEGER NOT NULL,
        status TEXT NOT NULL
      )
      """.trimIndent(),
    )
    db.execSQL(
      "CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, timestamp ASC)",
    )
  }

  override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
    // Current version is 1; handle future migrations here
  }

  @Synchronized
  fun insertMessage(
    id: String,
    conversationId: String,
    senderId: String,
    receiverId: String,
    payload: String,
    timestamp: Long,
    isSelf: Boolean,
    status: String,
  ): Boolean {
    val db = writableDatabase
    val values = ContentValues().apply {
      put("id", id)
      put("conversation_id", conversationId)
      put("sender_id", senderId)
      put("receiver_id", receiverId)
      put("payload", payload)
      put("timestamp", timestamp)
      put("is_self", if (isSelf) 1 else 0)
      put("status", status)
    }

    val rowId = db.insertWithOnConflict(
      "messages",
      null,
      values,
      SQLiteDatabase.CONFLICT_IGNORE,
    )
    return rowId != -1L
  }

  @Synchronized
  fun messageExists(id: String): Boolean {
    val db = readableDatabase
    val cursor = db.rawQuery("SELECT 1 FROM messages WHERE id = ? LIMIT 1", arrayOf(id))
    val exists = cursor.moveToFirst()
    cursor.close()
    return exists
  }

  @Synchronized
  fun getMessages(conversationId: String): List<SahaStoredMessage> {
    val messages = mutableListOf<SahaStoredMessage>()
    val db = readableDatabase
    val cursor = db.query(
      "messages",
      null,
      "conversation_id = ?",
      arrayOf(conversationId),
      null,
      null,
      "timestamp ASC",
    )

    while (cursor.moveToNext()) {
      messages.add(
        SahaStoredMessage(
          id = cursor.getString(cursor.getColumnIndexOrThrow("id")),
          conversationId = cursor.getString(cursor.getColumnIndexOrThrow("conversation_id")),
          senderId = cursor.getString(cursor.getColumnIndexOrThrow("sender_id")),
          receiverId = cursor.getString(cursor.getColumnIndexOrThrow("receiver_id")),
          payload = cursor.getString(cursor.getColumnIndexOrThrow("payload")),
          timestamp = cursor.getLong(cursor.getColumnIndexOrThrow("timestamp")),
          isSelf = cursor.getInt(cursor.getColumnIndexOrThrow("is_self")) == 1,
          status = cursor.getString(cursor.getColumnIndexOrThrow("status")),
        ),
      )
    }
    cursor.close()
    return messages
  }

  @Synchronized
  fun getAllConversationsJson(): String {
    val db = readableDatabase
    // Pick the most recent message for each conversation
    val query = """
      SELECT m.* FROM messages m
      INNER JOIN (
        SELECT conversation_id, MAX(timestamp) as max_timestamp
        FROM messages
        GROUP BY conversation_id
      ) latest ON m.conversation_id = latest.conversation_id AND m.timestamp = latest.max_timestamp
      ORDER BY m.timestamp DESC
    """.trimIndent()

    val cursor = db.rawQuery(query, null)
    val array = JSONArray()

    while (cursor.moveToNext()) {
      val obj = JSONObject().apply {
        put("conversationId", cursor.getString(cursor.getColumnIndexOrThrow("conversation_id")))
        put("lastMessageId", cursor.getString(cursor.getColumnIndexOrThrow("id")))
        put("senderId", cursor.getString(cursor.getColumnIndexOrThrow("sender_id")))
        put("preview", cursor.getString(cursor.getColumnIndexOrThrow("payload")))
        put("timestamp", cursor.getLong(cursor.getColumnIndexOrThrow("timestamp")))
        put("status", cursor.getString(cursor.getColumnIndexOrThrow("status")))
      }
      array.put(obj)
    }
    cursor.close()
    return array.toString()
  }

  @Synchronized
  fun clearMessages(conversationId: String): Int {
    val db = writableDatabase
    return db.delete("messages", "conversation_id = ?", arrayOf(conversationId))
  }

  companion object {
    private const val DATABASE_NAME = "saha_chat.db"
    private const val DATABASE_VERSION = 1

    @Volatile
    private var instance: SahaDatabaseHelper? = null

    fun getInstance(context: Context): SahaDatabaseHelper =
      instance ?: synchronized(this) {
        instance ?: SahaDatabaseHelper(context).also { instance = it }
      }
  }
}

