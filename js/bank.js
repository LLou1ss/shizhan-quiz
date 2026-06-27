// ===== IndexedDB 题库管理 =====

const DB_NAME = 'quiz_banks';
const DB_VERSION = 1;
const STORE_BANKS = 'banks';
const STORE_QUESTIONS = 'questions';

let db = null;

// 初始化数据库
function initDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(STORE_BANKS)) {
        db.createObjectStore(STORE_BANKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_QUESTIONS)) {
        const store = db.createObjectStore(STORE_QUESTIONS, { keyPath: 'key' });
        store.createIndex('bankId', 'bankId', { unique: false });
        store.createIndex('type', 'type', { unique: false });
      }
    };
    req.onsuccess = (e) => {
      db = e.target.result;
      resolve(db);
    };
    req.onerror = (e) => reject(e.target.error);
  });
}

// 生成唯一 ID
function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ===== 题库操作 =====
const BankDB = {
  // 列出所有题库
  async list() {
    if (!db) await initDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BANKS, 'readonly');
      const store = tx.objectStore(STORE_BANKS);
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = (e) => reject(e.target.error);
    });
  },

  // 获取单个题库信息
  async get(bankId) {
    if (!db) await initDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_BANKS, 'readonly');
      const req = tx.objectStore(STORE_BANKS).get(bankId);
      req.onsuccess = () => resolve(req.result);
      req.onerror = (e) => reject(e.target.error);
    });
  },

  // 创建题库
  async create(name, questions) {
    if (!db) await initDB();
    const bankId = uid();
    const bank = {
      id: bankId,
      name,
      createdAt: Date.now(),
      counts: {
        single: questions.single?.length || 0,
        truefalse: questions.truefalse?.length || 0,
        multi: questions.multi?.length || 0,
      },
    };

    const tx = db.transaction([STORE_BANKS, STORE_QUESTIONS], 'readwrite');

    // 保存题库信息
    tx.objectStore(STORE_BANKS).put(bank);

    // 保存所有题目
    const qStore = tx.objectStore(STORE_QUESTIONS);
    for (const type of ['single', 'truefalse', 'multi']) {
      for (const q of (questions[type] || [])) {
        qStore.put({
          key: `${bankId}_${type}_${q.id}`,
          bankId,
          type,
          ...q,
        });
      }
    }

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve(bank);
      tx.onerror = (e) => reject(e.target.error);
    });
  },

  // 删除题库
  async delete(bankId) {
    if (!db) await initDB();
    const tx = db.transaction([STORE_BANKS, STORE_QUESTIONS], 'readwrite');

    // 删除题库信息
    tx.objectStore(STORE_BANKS).delete(bankId);

    // 删除关联题目
    const qStore = tx.objectStore(STORE_QUESTIONS);
    const idx = qStore.index('bankId');
    const cursorReq = idx.openCursor(IDBKeyRange.only(bankId));
    cursorReq.onsuccess = (e) => {
      const cursor = e.target.result;
      if (cursor) {
        cursor.delete();
        cursor.continue();
      }
    };

    return new Promise((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onerror = (e) => reject(e.target.error);
    });
  },

  // 获取题库的题目
  async getQuestions(bankId, types = ['single', 'truefalse', 'multi']) {
    if (!db) await initDB();
    const questions = { single: [], truefalse: [], multi: [] };

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_QUESTIONS, 'readonly');
      const store = tx.objectStore(STORE_QUESTIONS);
      const idx = store.index('bankId');
      const req = idx.openCursor(IDBKeyRange.only(bankId));

      req.onsuccess = (e) => {
        const cursor = e.target.result;
        if (cursor) {
          const q = cursor.value;
          if (types.includes(q.type) && questions[q.type]) {
            questions[q.type].push({
              id: q.id, question: q.question,
              options: q.options, answer: q.answer,
            });
          }
          cursor.continue();
        } else {
          // 按 id 排序
          for (const t of Object.keys(questions)) {
            questions[t].sort((a, b) => a.id - b.id);
          }
          resolve(questions);
        }
      };
      req.onerror = (e) => reject(e.target.error);
    });
  },

  // 获取单个类型的题目数量
  async getCounts(bankId) {
    const bank = await this.get(bankId);
    return bank ? bank.counts : { single: 0, truefalse: 0, multi: 0 };
  },
};

// 首次使用：从默认 JSON 导入
async function initDefaultBank() {
  const banks = await BankDB.list();
  if (banks.length > 0) return banks[0]; // 已有题库

  try {
    const resp = await fetch('questions.json');
    const data = await resp.json();
    return await BankDB.create('纲要题库', data);
  } catch (e) {
    console.error('默认题库导入失败:', e);
    return null;
  }
}
