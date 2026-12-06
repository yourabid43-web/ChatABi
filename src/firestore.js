import { getFirestore, collection, doc, getDocs, setDoc, deleteDoc, serverTimestamp } from 'firebase/firestore'
import { app } from './firebase'

const db = getFirestore(app)

export async function loadCloudChats(userId) {
  const snapshot = await getDocs(
    collection(db, 'users', userId, 'chats')
  )

  return snapshot.docs.map(item => {
    const chatData = item.data()
    delete chatData.updatedAt

    return {
      ...chatData,
      id: Number(item.id) || item.id
    }
  })
}

export async function saveCloudChats(userId, chats) {
  await Promise.all(chats.map(chat =>
    setDoc(
      doc(db, 'users', userId, 'chats', String(chat.id)),
      {
        title: chat.title || 'New Chat',
        messages: chat.messages || [],
        updatedAt: serverTimestamp()
      }
    )
  ))
}

export async function deleteCloudChat(userId, id) {
  await deleteDoc(
    doc(db, 'users', userId, 'chats', String(id))
  )
}
