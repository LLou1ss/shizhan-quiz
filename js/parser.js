// ===== 题库解析引擎 =====
// 策略链模式，支持多种 docx 格式

const QuestionParser = {
  /**
   * 解析上传的文件，返回 { single, truefalse, multi }
   */
  async parse(file) {
    const ext = file.name.split('.').pop().toLowerCase();
    
    // .doc 格式不支持（mammoth.js 只能处理 .docx）
    if (ext === 'doc') {
      throw new Error(
        '不支持 .doc 格式（旧版 Word）。请用 Word 打开后「另存为」→ 选择 .docx 格式，再重新导入。'
      );
    }
    if (ext !== 'docx') {
      throw new Error('仅支持 .docx 文件');
    }

    // mammoth 转为 HTML
    const arrayBuffer = await file.arrayBuffer();
    const result = await mammoth.convertToHtml({ arrayBuffer });
    const html = result.value;

    if (result.messages.length > 0) {
      console.warn('mammoth warnings:', result.messages);
    }

    // 用 HTML 解析器提取段落
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const elements = this._extractElements(doc);

    // 尝试策略链（按优先级）
    const strategies = [
      this._inlineAnswerWithOptions,   // 格式B：题干含(答案) + 后续段落为选项
      this._inlineAnswerNoOptions,      // 格式A：题干含(答案)，无选项
      this._fieldBasedStrategy,         // 格式C：章节/题型/题干/答案 字段格式
    ];

    for (const strategy of strategies) {
      const result = strategy.call(this, elements);
      if (result && this._hasQuestions(result)) {
        return result;
      }
    }

    // 分析文件内容，给出具体建议
    const analysis = this._analyzeFile(elements);
    throw new Error(analysis || '无法识别题库格式，请确认文档结构与示例一致');
  },

  _hasQuestions(result) {
    return (result.single?.length || 0) +
           (result.truefalse?.length || 0) +
           (result.multi?.length || 0) > 0;
  },

  // 从 HTML body 提取顺序排列的段落
  _extractElements(doc) {
    const elements = [];
    const body = doc.body;

    for (const node of body.childNodes) {
      const tag = node.tagName;
      const text = (node.textContent || '').trim();
      if (!text) continue;

      if (tag === 'P' || tag === 'DIV' || tag === 'H1' || tag === 'H2' || tag === 'H3' || tag === 'H4' || tag === 'LI') {
        elements.push({ type: 'p', text });
      } else if (tag === 'TABLE') {
        const rows = [];
        for (const row of node.querySelectorAll('tr')) {
          const cells = [];
          for (const cell of row.querySelectorAll('td, th')) {
            cells.push((cell.textContent || '').trim());
          }
          if (cells.length > 0) rows.push(cells);
        }
        if (rows.length > 0) elements.push({ type: 'table', rows });
      }
    }

    return elements;
  },

  // 判断题答案归一化
  _normalizeAnswer(raw) {
    const a = raw.trim().toUpperCase();
    if (a === '对' || a === '√' || a === '是' || a === '正确' || a === 'T' || a === 'TRUE') return '√';
    if (a === '错' || a === '×' || a === '否' || a === '错误' || a === 'F' || a === 'FALSE') return '×';
    return a;
  },

  // ===== 策略1：题干含(答案) + 后续段落为选项（最常见格式） =====
  // 格式：
  //   1. 中国封建社会的基本生产结构是(D)。
  //   A．手工业 / B．农业经济 / C．工业 / D．小农经济
  // 判断题：
  //   32. 毛泽东在《论十大关系》中提出...(错)
  _inlineAnswerWithOptions(elements) {
    const questions = { single: [], truefalse: [], multi: [] };
    const idCounter = { single: 0, truefalse: 0, multi: 0 };

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (el.type !== 'p') continue;
      if (this._isSkipLine(el.text)) continue;

      // 匹配题干末尾的答案：支持 (D) (AD) (√) (对) (错) 等
      const match = el.text.match(/[（(]\s*([A-E√×对错]{1,5})\s*[）)]\s*[。.]?\s*$/);
      if (!match) continue;

      const rawAnswer = match[1].trim();
      const normalized = this._normalizeAnswer(rawAnswer);

      // 提取题干（替换答案为（ ））
      let question = el.text
        .replace(/[（(]\s*[A-E√×对错]{1,5}\s*[）)]\s*[。.]?\s*$/, '（ ）')
        .replace(/^[\d]+[\.\、\．]\s*/, '')
        .trim();

      if (!question) continue;

      // 判断题
      if (normalized === '√' || normalized === '×') {
        idCounter.truefalse++;
        questions.truefalse.push({
          id: idCounter.truefalse, question, answer: normalized,
        });
        continue;
      }

      // 收集后续选项（以 A．/A、/A. 等开头的段落）
      let options = [];
      let j = i + 1;
      while (j < elements.length && elements[j].type === 'p') {
        const optText = elements[j].text;
        if (/^[A-E][．\、\.\s]/.test(optText)) {
          options.push(optText.replace(/^[A-E][．\、\.\s]+/, '').trim());
          j++;
        } else {
          break;
        }
      }

      // 标准化选择题答案
      const answer = normalized;  // already uppercase by _normalizeAnswer

      // 多选（答案长度 > 1）
      if (answer.length > 1) {
        idCounter.multi++;
        questions.multi.push({
          id: idCounter.multi, question, options, answer,
        });
      } else {
        idCounter.single++;
        questions.single.push({
          id: idCounter.single, question, options, answer,
        });
      }

      // 跳过已处理的选项行
      i = j - 1;
    }

    return questions;
  },

  // ===== 策略2：题干含(答案)，无选项（纯答案版） =====
  _inlineAnswerNoOptions(elements) {
    const questions = { single: [], truefalse: [], multi: [] };
    const idCounter = { single: 0, truefalse: 0, multi: 0 };

    for (let i = 0; i < elements.length; i++) {
      const el = elements[i];
      if (el.type !== 'p') continue;
      if (this._isSkipLine(el.text)) continue;

      const match = el.text.match(/[（(]\s*([A-E√×对错]{1,5})\s*[）)]/);
      if (!match) continue;

      const rawAnswer = match[1].trim();
      const answer = this._normalizeAnswer(rawAnswer);

      let question = el.text
        .replace(/[（(]\s*[A-E√×对错]{1,5}\s*[）)]/, '（ ）')
        .replace(/^[\d]+[\.\、\．]\s*/, '')
        .trim();

      if (!question) continue;

      if (answer === '√' || answer === '×') {
        idCounter.truefalse++;
        questions.truefalse.push({ id: idCounter.truefalse, question, answer });
      } else if (answer.length > 1) {
        idCounter.multi++;
        questions.multi.push({ id: idCounter.multi, question, options: [], answer });
      } else {
        idCounter.single++;
        questions.single.push({ id: idCounter.single, question, options: [], answer });
      }
    }

    return questions;
  },

  // ===== 策略3：字段格式（章节题库） =====
  // 格式：
  //   章节：绪论
  //   题型：单选题
  //   题干：(       )是我们理解当前所处历史方位的关键词。
  //   A、新思想 / B、新举措 / C、新格局 / D、新时代
  //   答案：D
  _fieldBasedStrategy(elements) {
    const questions = { single: [], truefalse: [], multi: [] };
    const idCounter = { single: 0, truefalse: 0, multi: 0 };

    let i = 0;
    while (i < elements.length) {
      const el = elements[i];
      if (el.type !== 'p') { i++; continue; }

      // 检测 题型：xxx
      const typeMatch = el.text.match(/^题型[：:]\s*(.+)/);
      if (!typeMatch) { i++; continue; }

      const qType = typeMatch[1].trim();
      let mappedType = null;
      if (/单选/.test(qType)) mappedType = 'single';
      else if (/判断/.test(qType)) mappedType = 'truefalse';
      else if (/多选/.test(qType)) mappedType = 'multi';
      else { i++; continue; }

      // 下一行应该是 题干：xxx
      i++;
      if (i >= elements.length) break;
      let questionText = '';
      if (elements[i].type === 'p') {
        const qMatch = elements[i].text.match(/^题干[：:]\s*(.+)/);
        if (qMatch) {
          questionText = qMatch[1].trim();
        } else {
          i--;
          continue;
        }
      }

      // 收集选项（以字母开头的行）
      i++;
      const options = [];
      while (i < elements.length && elements[i].type === 'p') {
        const optMatch = elements[i].text.match(/^([A-E])[．\、\.\s]+(.+)/);
        if (optMatch) {
          options.push(optMatch[2].trim());
          i++;
        } else if (/^答案[：:]/.test(elements[i].text)) {
          break;
        } else {
          break;
        }
      }

      // 答案行
      let answer = '';
      if (i < elements.length && elements[i].type === 'p') {
        const ansMatch = elements[i].text.match(/^答案[：:]\s*(.+)/);
        if (ansMatch) {
          const raw = ansMatch[1].trim();
          answer = this._normalizeAnswer(raw);
          i++;
        }
      }

      if (!questionText || !answer) continue;

      if (mappedType === 'truefalse') {
        idCounter.truefalse++;
        questions.truefalse.push({ id: idCounter.truefalse, question: questionText, answer });
      } else if (mappedType === 'multi') {
        idCounter.multi++;
        questions.multi.push({ id: idCounter.multi, question: questionText, options, answer });
      } else {
        idCounter.single++;
        questions.single.push({ id: idCounter.single, question: questionText, options, answer });
      }
    }

    return questions;
  },

  // ===== 辅助：分析文件内容 =====
  _analyzeFile(elements) {
    let paragraphsWithBlank = 0;   // 含空白括号的题干
    let paragraphsWithAnswer = 0;  // 含答案括号的题干
    let hasFieldHeaders = false;    // 含 题型：/答案：等字段

    for (const el of elements) {
      if (el.type !== 'p') continue;
      const t = el.text;
      if (/[（(]\s*[A-E√×对错]{1,5}\s*[）)]/.test(t)) paragraphsWithAnswer++;
      else if (/[（(]\s*[）)]/.test(t) || /[（(]\s{2,}[）)]/.test(t)) paragraphsWithBlank++;
      if (/^(题型|题干|答案|章节)[：:]/.test(t)) hasFieldHeaders = true;
    }

    if (paragraphsWithBlank > 5 && paragraphsWithAnswer === 0) {
      return '此文件是考试试卷（只有空白括号，没有答案）。\n请使用「完整题库」版本（文件名含"完整题库"或"最终版"），或带有参考答案的文件。';
    }
    if (paragraphsWithAnswer === 0 && !hasFieldHeaders) {
      return '未检测到题目格式。支持以下格式：\n1. 题干含答案如「…是(D)。」\n2. 题型/题干/答案 字段格式\n请使用「中国近代史纲要_完整题库_最终版.docx」等文件。';
    }
    return null; // fallback to default error
  },

  // ===== 辅助：判断是否跳过该行 =====
  _isSkipLine(text) {
    // 跳过纯标题/章节/说明行
    if (/^(导论|绪论|第[一二三四五六七八九十\d]+章|中国近代史|期末题库|括号内已|课程题库|本大题|年版)/.test(text)) return true;
    // 跳过题型统计行
    if (/^[一二三四五六七八九十]、\s*(单项|多项|判断)/.test(text)) return true;
    if (/^(单项选择题|多项选择题|判断题)/.test(text)) return true;
    // 跳过纯数字或太短的行
    if (/^[\d\s\.\、]+$/.test(text)) return true;
    if (text.length < 3) return true;
    return false;
  },

  // ===== 去重 =====
  deduplicate(questions) {
    const seen = new Set();
    for (const key of ['single', 'truefalse', 'multi']) {
      const filtered = [];
      for (const q of (questions[key] || [])) {
        const hash = q.question.slice(0, 50);
        if (!seen.has(hash)) {
          seen.add(hash);
          q.id = filtered.length + 1;
          filtered.push(q);
        }
      }
      questions[key] = filtered;
    }
    return questions;
  },

  // ===== 导出为 JSON 字符串 =====
  toJSON(questions) {
    return JSON.stringify(questions, null, 2);
  },
};
