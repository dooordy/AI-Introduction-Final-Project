const byId = (id) => document.getElementById(id);

function node(tag, text, className) {
  const item = document.createElement(tag);
  if (text !== undefined) item.textContent = text;
  if (className) item.className = className;
  return item;
}

export function createQuizView() {
  const dialog = byId("quiz");
  const open = byId("open-quiz");
  const generate = byId("generate-quiz");
  const count = byId("quiz-count");
  const roundSelect = byId("quiz-round");
  const form = byId("quiz-form");
  const questionList = byId("quiz-questions");
  const grade = byId("grade-quiz");
  const previous = byId("previous-question");
  const next = byId("next-question");
  const review = byId("quiz-review");
  const status = byId("quiz-status");
  const drafts = new Map();
  let video;
  let pending;
  let activeId;
  let latestId;
  let working = "";
  let error = "";

  function selectedQuiz() {
    return video?.quizzes?.find(({ id }) => id === activeId);
  }

  function getDraft(quiz) {
    if (!drafts.has(quiz.id)) drafts.set(quiz.id, { index: 0, answers: Array(quiz.questions.length).fill(null) });
    return drafts.get(quiz.id);
  }

  function showAnswered(answers) {
    byId("quiz-answered").textContent = "已答 " + answers.filter(Number.isInteger).length + "／" + answers.length + " 題";
    grade.disabled = Boolean(pending || working) || answers.some((answer) => answer === null);
  }

  function renderQuestions(quiz) {
    const { index, answers } = getDraft(quiz);
    const item = quiz.questions[index];
    const card = node("div", undefined, "quiz-question");
    const heading = node("h3", item.question);
    heading.id = "quiz-question-title";
    heading.tabIndex = -1;
    const options = node("fieldset", undefined, "quiz-options");
    options.setAttribute("aria-labelledby", heading.id);
    item.options.forEach((option, optionIndex) => {
      const label = node("label", undefined, "quiz-choice");
      const radio = node("input");
      radio.type = "radio";
      radio.name = "question-" + index;
      radio.checked = answers[index] === optionIndex;
      radio.addEventListener("change", () => {
        answers[index] = optionIndex;
        showAnswered(answers);
      });
      label.append(radio, node("span", option));
      options.append(label);
    });
    card.append(node("p", "第 " + (index + 1) + "／" + quiz.questions.length + " 題", "quiz-question-number"), heading, options);
    questionList.replaceChildren(card);
    questionList.scrollTop = 0;
    previous.disabled = index === 0;
    next.disabled = index === quiz.questions.length - 1;
    showAnswered(answers);
    return heading;
  }

  function stepQuestion(direction) {
    const quiz = selectedQuiz();
    if (!quiz || quiz.result) return;
    const draft = getDraft(quiz);
    const index = draft.index + direction;
    if (index >= 0 && index < quiz.questions.length) {
      draft.index = index;
      renderQuestions(quiz).focus({ preventScroll: true });
    }
  }

  function renderReview(quiz) {
    const { correct, wrong } = quiz.result;
    const score = Math.round(correct * 100 / quiz.questions.length);
    const result = node("h3", "答對 " + correct + "／" + quiz.questions.length + " 題（" + score + " 分）");
    result.id = "quiz-result";
    result.tabIndex = -1;
    review.replaceChildren(result);
    if (!wrong.length) {
      review.append(node("p", "全部答對。"));
      return;
    }
    const list = node("div", undefined, "quiz-wrong-list");
    for (const { index, chosenIndex } of wrong) {
      const item = quiz.questions[index];
      const card = node("article", undefined, "paper quiz-wrong");
      card.append(
        node("h4", (index + 1) + ". " + item.question),
        node("p", "你的答案　" + item.options[chosenIndex], "quiz-missed"),
        node("p", "正確答案　" + item.options[item.correctIndex], "quiz-correct"),
        node("p", item.explanation)
      );
      if (item.reference) card.append(node("p", "回顧位置　" + item.reference, "quiz-reference"));
      list.append(card);
    }
    review.append(node("h3", "錯題整理"), list);
  }

  function render() {
    if (!dialog.open) return;
    const rounds = video?.quizzes ?? [];
    const quiz = selectedQuiz();
    const generating = working === "generate-quiz" || (pending?.key === video?.key && pending?.kind === "generate-quiz");
    byId("quiz-video").textContent = video?.title ?? "";
    generate.textContent = rounds.length ? "再出一組" : "產生試題";
    count.disabled = generate.disabled = Boolean(pending || working);
    byId("quiz-round-control").hidden = rounds.length < 2;
    roundSelect.replaceChildren(...rounds.map((item, index) => {
      const record = item.result ? " · 答對 " + item.result.correct + " 題" : " · 尚未交卷";
      const option = node("option", "第 " + (index + 1) + " 組 · " + item.questions.length + " 題" + record);
      option.value = item.id;
      option.selected = item.id === activeId;
      return option;
    }));
    status.textContent = error || (generating ? "正在產生試題，完成後會在這裡顯示。" : "");
    status.hidden = !status.textContent;
    status.classList.toggle("error", Boolean(error));
    form.hidden = !quiz || Boolean(quiz.result);
    review.hidden = !quiz?.result;
    if (quiz?.result) renderReview(quiz);
    else if (quiz) renderQuestions(quiz);
  }

  async function send(type, data) {
    if (working || pending || !video) return;
    working = type;
    error = "";
    const key = video.key;
    render();
    try {
      const response = await chrome.runtime.sendMessage({ type, key, ...data });
      if (!response?.ok) throw Error(response?.error ?? "無法完成小考操作，請再試一次。");
      return true;
    } catch (failure) {
      if (video?.key === key) error = failure.message;
      return false;
    } finally {
      working = "";
      render();
    }
  }

  open.addEventListener("click", () => {
    if (!video || dialog.open) return;
    dialog.showModal();
    render();
  });
  byId("close-quiz").addEventListener("click", () => dialog.close());
  roundSelect.addEventListener("change", () => {
    activeId = roundSelect.value;
    render();
  });
  previous.addEventListener("click", () => stepQuestion(-1));
  next.addEventListener("click", () => stepQuestion(1));
  generate.addEventListener("click", () => send("generate-quiz", { count: Number(count.value) }));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const quiz = selectedQuiz();
    if (!quiz || quiz.result || grade.disabled) return;
    if (await send("grade-quiz", { quizId: quiz.id, answers: [...getDraft(quiz).answers] })) {
      drafts.delete(quiz.id);
      byId("quiz-result")?.focus();
    }
  });

  return {
    update(currentVideo, currentPending, libraryError, interrupted) {
      const changedVideo = video?.key !== currentVideo?.key;
      if (changedVideo) {
        if (dialog.open) dialog.close();
        activeId = latestId = undefined;
        error = "";
        drafts.clear();
      }
      if (pending?.kind === "generate-quiz" && pending.key === currentVideo?.key && !currentPending) {
        error = libraryError || (interrupted ? "試題產生已中斷，可以重新出題。" : "");
      }
      video = currentVideo;
      pending = currentPending;
      open.hidden = !video?.summary;
      const latest = video?.quizzes?.at(-1);
      if (latest && latest.id !== latestId) activeId = latestId = latest.id;
      render();
    }
  };
}
