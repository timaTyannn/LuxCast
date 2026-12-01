/**
 * The interface's words in Russian and English. The shell resolves «auto» and tells each page its
 * language (`app_view().lang`, `pick_info().lang`, `editor_info().lang`); a page opened in a plain browser (`bun run dev`)
 * follows the browser. No «·» anywhere: commas.
 */
export type Lang = "ru" | "en";

const D = {
  // the window
  subtitle: ["запись экрана", "screen recorder"],
  lead: ["Область, окно или весь экран со звуком. Потом фон, рамка, плавный курсор и зум к кликам.", "An area, a window or the whole screen with sound. Then a background, a frame, a smooth cursor and zoom on the clicks."],
  tabRecord: ["ЗАПИСИ", "RECORDINGS"],
  tabSettings: ["НАСТРОЙКИ", "SETTINGS"],
  minimize: ["Свернуть", "Minimise"],
  hideToTray: ["Свернуть в трей", "Hide to the tray"],
  version: ["Версия", "Version"],
  updCheck: ["Проверить обновления", "Check for updates"],
  updChecking: ["Проверяю…", "Checking…"],
  updLatest: ["У тебя последняя версия", "You have the latest version"],
  updAvailable: ["Доступна версия {0}", "Version {0} is available"],
  updInstall: ["Обновить до {0}", "Update to {0}"],
  updNotes: ["Что нового", "What's new"],
  updDownloading: ["Скачиваю: {0} %", "Downloading: {0} %"],
  updRestarting: ["Перезапускаю…", "Restarting…"],
  updDone: ["Обновлено до {0}", "Updated to {0}"],
  updAuto: ["Проверять при открытии настроек", "Check when the settings open"],
  updLine: ["Новые версии берутся из релизов на GitHub и сверяются по SHA-256.", "New versions come from the GitHub releases and are checked by SHA-256."],
  fps120Line: ["Плавнее, но файл больше. Если монитор показывает меньше 120 Гц, запись пойдёт с его частотой. Видео в 120 кадров можно сохранить и из записи в 60: курсор и зум рисуются заново.", "Smoother, but a bigger file. If the monitor shows less than 120 Hz, the recording goes at its rate. A 120 fps video can be saved from a 60 fps recording too: the cursor and the zoom are drawn anew."],
  // a new recording
  newRec: ["НОВАЯ ЗАПИСЬ", "NEW RECORDING"],
  modeArea: ["Область", "Area"],
  modeWindow: ["Окно", "Window"],
  modeScreen: ["Экран", "Screen"],
  modeAreaLine: ["Выдели часть экрана", "Select a part of the screen"],
  modeWindowLine: ["Запись идёт по окну, даже если его закрыть другим", "Follows the window, even when something covers it"],
  modeScreenLine: ["Весь монитор под курсором", "The whole monitor under the cursor"],
  sound: ["ЗВУК", "SOUND"],
  systemAudio: ["Звук ПК", "PC sound"],
  systemAudioLine: ["что играет на компьютере", "what the computer plays"],
  mic: ["Микрофон", "Microphone"],
  micLine: ["твой голос, отдельной дорожкой", "your voice, on a track of its own"],
  micDefault: ["Как в Windows", "As in Windows"],
  cameraLabel: ["КАМЕРА", "CAMERA"],
  camera: ["Вебкамера", "Webcam"],
  cameraLine: ["твоё лицо в углу ролика, отдельным файлом", "your face in a corner of the video, a file of its own"],
  cameraNone: ["камера не найдена", "no camera found"],
  cameraFirst: ["Первая", "The first one"],
  keysLabel: ["КЛАВИШИ", "KEYS"],
  importVideo: ["Открыть видео…", "Open a video…"],
  keysOnScreen: ["Клавиши на экране", "Keys on screen"],
  keysOnScreenLine: ["только сочетания и служебные клавиши, обычный набор текста не пишется", "shortcuts and special keys only, plain typing is never kept"],
  sttTitle: ["СУБТИТРЫ", "SUBTITLES"],
  sttLead: ["Как редактор превращает речь в строки субтитров. Локально всё остаётся на этом компьютере; через сервис звук записи уходит туда по твоему ключу.", "How the editor turns speech into subtitle lines. Locally, everything stays on this computer; through a service, the recording's sound goes there with your key."],
  sttLocal: ["Локально (whisper)", "Locally (whisper)"],
  sttLocalLine: ["без интернета и ключей, программа и модель скачиваются один раз по кнопке", "no internet or keys; the program and a model are downloaded once, on the button"],
  sttOpenai: ["OpenAI", "OpenAI"],
  sttOpenaiLine: ["модель whisper-1, нужен ключ OpenAI", "the whisper-1 model, an OpenAI key needed"],
  sttGroq: ["Groq", "Groq"],
  sttGroqLine: ["whisper-large-v3-turbo, быстро, нужен ключ Groq", "whisper-large-v3-turbo, fast, a Groq key needed"],
  sttCustom: ["Другой сервис", "Another service"],
  sttCustomLine: ["любой с адресом /audio/transcriptions, как у OpenAI, свой сервер тоже", "any with OpenAI's /audio/transcriptions address, a server of your own too"],
  sttModel: ["Модель", "Model"],
  sttBase: ["Base", "Base"],
  sttSmall: ["Small, точнее", "Small, more accurate"],
  sttReady: ["Готово: распознавание работает без интернета", "Ready: recognition works without the internet"],
  sttDownload: ["Скачать ({0})", "Download ({0})"],
  sttDownloadLine: ["с GitHub (whisper.cpp) и Hugging Face (модель)", "from GitHub (whisper.cpp) and Hugging Face (the model)"],
  sttGettingBin: ["Скачиваю программу", "Downloading the program"],
  sttGettingModel: ["Скачиваю модель", "Downloading the model"],
  sttAddress: ["Адрес", "Address"],
  sttApiModel: ["Модель", "Model"],
  sttKey: ["Ключ", "Key"],
  sttKeyKept: ["сохранён, можно заменить", "kept, can be replaced"],
  sttKeyOptional: ["если сервис просит", "if the service asks for one"],
  sttSaveKey: ["Сохранить", "Save"],
  sttKeySaved: ["Ключ хранится в Windows (Диспетчер учётных данных)", "The key is kept by Windows (Credential Manager)"],
  sttKeyNone: ["Ключа нет", "No key"],
  sttKeyRemove: ["Убрать ключ", "Remove the key"],
  sttSent: ["Когда ты нажмёшь «Распознать речь», звук записи отправится этому сервису.", "When you press «Recognize speech», the recording's sound goes to this service."],
  sttLang: ["Язык речи", "Speech language"],
  sttLangAuto: ["Определить сам", "Detect it"],
  picture: ["КАРТИНКА", "PICTURE"],
  fps: ["Кадров в секунду", "Frames per second"],
  countdown: ["Отсчёт 3-2-1", "Countdown 3-2-1"],
  keyRecordLine: ["запись и стоп из любой программы", "record and stop from any program"],
  // the list
  recordings: ["ЗАПИСИ", "RECORDINGS"],
  recEmpty: ["Здесь появятся записи. Редактировать их можно в любой момент.", "Recordings appear here. They can be edited any time."],
  recOpen: ["Открыть в редакторе", "Open in the editor"],
  recShow: ["Показать в папке", "Show in folder"],
  recRename: ["Переименовать", "Rename"],
  recDelete: ["Удалить", "Delete"],
  recDeleteAsk: ["Удалить запись? Она уйдёт в Корзину, сохранённые видео останутся.", "Delete the recording? It goes to the Recycle Bin; exported videos stay."],
  recDeleteYes: ["Удалить", "Delete"],
  cancel: ["Отмена", "Cancel"],
  edited: ["изменена", "edited"],
  // the picker
  pkHint: ["Выдели область мышью", "Drag to select an area"],
  pkHintWindow: ["Щёлкни по окну", "Click a window"],
  pkHintKeys: ["ENTER начать, ESC выйти", "ENTER to start, ESC to leave"],
  pkStart: ["Начать запись", "Start recording"],
  pkClose: ["Закрыть (ESC)", "Close (ESC)"],
  pkMicNone: ["Микрофон не открылся", "The microphone did not open"],
  pkFailed: ["Запись не началась", "The recording did not start"],
  // the plaque
  barRec: ["Запись", "Recording"],
  barPaused: ["Пауза", "Paused"],
  barStop: ["Стоп", "Stop"],
  barPause: ["Пауза", "Pause"],
  barGoOn: ["Продолжить", "Go on"],
  barSaving: ["Запись сохраняется", "Saving the recording"],
  // the footer
  footArea: ["ОБЛАСТЬ", "AREA"],
  // the settings
  setTitle: ["настройки", "settings"],
  setLead: ["Работает в трее. Запись начинается клавишей, из трея или кнопками на вкладке «Записи».", "Lives in the tray. A recording starts with the key, from the tray or with the buttons on «Recordings»."],
  keys: ["КЛАВИШИ", "KEYS"],
  keyRecord: ["Запись и стоп", "Record and stop"],
  keyOpen: ["Открыть окно", "Open the window"],
  keyNone: ["НЕ ЗАДАНА", "NOT SET"],
  keySet: ["Задать", "Set"],
  keyListen: ["Нажми сочетание", "Press the keys"],
  keyListenHint: ["ESC отмена, BACKSPACE убрать", "ESC cancel, BACKSPACE clear"],
  keyTaken: ["Занята другой программой", "Taken by another program"],
  keyNeedsModifier: ["Нужен Ctrl, Alt или Win", "Needs Ctrl, Alt or Win"],
  apps: ["ГДЕ РАБОТАЮТ КЛАВИШИ", "WHERE THE KEYS WORK"],
  appsLine: ["Во всех программах или только в части из них. Пока идёт запись, клавиша стопа работает везде.", "In every program or only in some. While recording, the stop key works everywhere."],
  appsAll: ["Везде", "Everywhere"],
  appsExcept: ["Везде, кроме", "Everywhere but"],
  appsOnly: ["Только в", "Only in"],
  appsExceptLine: ["В этих программах клавиши достанутся самой программе.", "In these programs the keys go to the program itself."],
  appsOnlyLine: ["Клавиши работают только в этих программах.", "The keys work only in these programs."],
  appsEmpty: ["Список пуст: добавь программу.", "The list is empty: add a program."],
  appsAdd: ["Добавить из открытых", "Add from the open ones"],
  appsAddHide: ["Скрыть открытые", "Hide the open ones"],
  appsPick: ["Выбрать .exe", "Choose an .exe"],
  appsNoneOpen: ["Открытых программ не видно.", "No open programs to show."],
  appsRemove: ["Убрать", "Remove"],
  appsListed: ["в списке", "listed"],
  where: ["КУДА СОХРАНЯТЬ ВИДЕО", "WHERE VIDEOS GO"],
  change: ["Изменить", "Change"],
  open: ["Открыть", "Open"],
  system: ["СИСТЕМА", "SYSTEM"],
  autostart: ["Запускать вместе с Windows", "Start with Windows"],
  language: ["Язык", "Language"],
  langAuto: ["Как в Windows", "System"],
  about: ["О ПРОГРАММЕ", "ABOUT"],
  aboutLine: ["Открытый код, лицензия MIT. Пишет и кодирует средствами Windows, без FFmpeg.", "Open source, MIT licence. Records and encodes with what Windows has, no FFmpeg."],
  source: ["Исходный код", "Source code"],
  licensesLine: ["По мотивам OpenScreen (MIT). Шрифты Geologica и IBM Plex Mono (OFL 1.1).", "After OpenScreen (MIT). The Geologica and IBM Plex Mono fonts (OFL 1.1)."],
  licenses: ["Лицензии", "Licences"],
  licensesOpen: ["Открыть", "Open"],
  errorTitle: ["Не получилось", "Didn't work"],
  // the editor
  edSaved: ["Сохранено", "Saved"],
  edSaving: ["Сохраняется…", "Saving…"],
  edExport: ["Экспорт", "Export"],
  edClose: ["Закрыть", "Close"],
  edMaximize: ["Развернуть", "Maximise"],
  edNoGpu: ["Редактору нужен WebGPU: обнови драйвер видеокарты.", "The editor needs WebGPU: update the video card's driver."],
  edNoRecording: ["Запись не открылась", "The recording did not open"],
  edBg: ["ФОН", "BACKGROUND"],
  edGradient: ["Градиент", "Gradient"],
  edColor: ["Цвет", "Colour"],
  edImage: ["Картинка", "Picture"],
  edAddImage: ["Добавить картинку", "Add a picture"],
  edDesktop: ["Обои рабочего стола", "Desktop wallpaper"],
  edDesktopShort: ["Рабочий стол", "Desktop"],
  edRecordings: ["Записи", "Recordings"],
  edCrop: ["Обрезать кадр", "Crop the frame"],
  edCropDone: ["Готово", "Done"],
  edCropAll: ["Весь кадр", "Whole frame"],
  edCropCancel: ["Отмена", "Cancel"],
  edCropped: ["Обрезано до {0}", "Cropped to {0}"],
  edCropOff: ["Убрать обрезку", "Remove the crop"],
  edMotionBlur: ["Размытие", "Motion blur"],
  edAddSpeed: ["Скорость", "Speed"],
  edAddNote: ["Пометка", "Note"],
  edTrackSpeed: ["Скорость", "Speed"],
  edTrackNote: ["Пометки", "Notes"],
  edSpeedPop: ["Скорость", "Speed"],
  edSpeedNote: ["Звук идёт с той же скоростью, голос не меняется", "The sound goes at the same speed, the voice stays as it is"],
  edNotePop: ["Пометка", "Note"],
  edNoteTextKind: ["Текст", "Text"],
  edNoteArrow: ["Стрелка", "Arrow"],
  edNoteBox: ["Рамка", "Box"],
  edNoteBlur: ["Скрыть", "Hide"],
  edNoteBlurLine: ["Эта часть экрана станет мозаикой: пароли, почта, лишнее", "This part of the screen turns into a mosaic: passwords, mail, the rest"],
  edNoteText: ["Подпись", "Caption"],
  edNoteSize: ["Размер", "Size"],
  edNotePlaceText: ["Щёлкни по превью, где поставить", "Click the preview where it goes"],
  edNotePlaceDrag: ["Протяни по превью от начала до конца", "Drag on the preview from start to end"],
  edCamera: ["Камера", "Camera"],
  edPresets: ["Вид", "Look"],
  edPauses: ["Паузы", "Pauses"],
  edLive: ["Живые", "Live"],
  edBgMotion: ["Движение", "Motion"],
  edBgColors: ["Цвета", "Colours"],
  edTrackSpot: ["Прожектор", "Spotlight"],
  edTrackSub: ["Субтитры", "Subtitles"],
  edSubPop: ["СУБТИТР", "SUBTITLE"],
  edSubText: ["Текст строки", "The line's text"],
  edSubTextNote: ["Enter: новая строка, Esc: готово. Короткие слова (в, на, и…) сами не остаются в конце строки, строки выравниваются по длине.", "Enter: a new line, Esc: done. Short words (a, to, and…) never end a line; the lines come out even."],
  edSubSplit: ["Разделить", "Split"],
  edSubSplitWhere: ["Поставь курсор времени внутрь строки", "Put the playhead inside the line"],
  edSubJoin: ["Слить", "Join"],
  edSubJoinTip: ["Слить со следующей строкой", "Join with the next line"],
  edTrans: ["Склейки", "Joins"],
  edTransDur: ["Длина", "Length"],
  edTransHere: ["ПЕРЕХОД ЗДЕСЬ", "THE TRANSITION HERE"],
  edTransAsAll: ["Как везде", "As everywhere"],
  edTrans_none: ["Без перехода", "None"],
  edTrans_fade: ["Наплыв", "Dissolve"],
  edTrans_slide: ["Сдвиг", "Push"],
  edTrans_zoom: ["Зум", "Zoom"],
  edTrans_card: ["Карточка", "Card"],
  edTrans_wipe: ["Шторка", "Wipe"],
  edTransLine: ["На каждом месте, где что-то вырезано. У отдельного выреза можно поставить свой, щёлкнув по нему на таймлайне.", "At every place where something was cut out. A cut can have its own: click it on the timeline."],
  edTransNoCuts: ["Переходы появятся там, где что-то вырезано (клавиша X).", "Transitions show where something is cut out (key X)."],
  edSubsWheel: ["Колесо мыши над субтитрами на превью тоже меняет их размер.", "The mouse wheel over the subtitles on the preview changes their size too."],
  edMusic: ["Музыка", "Music"],
  edSec: ["с", "s"],
  edMusicRemove: ["Убрать", "Remove"],
  edMusicVolume: ["Громкость", "Volume"],
  edMusicDuck: ["Тише под голос", "Lower under the voice"],
  edMusicFadeIn: ["Появление", "Fade in"],
  edMusicFadeOut: ["Затухание", "Fade out"],
  edMusicPick: ["Выбрать музыку…", "Choose music…"],
  edMusicList: ["МУЗЫКА", "MUSIC"],
  edMusicAll: ["Вся", "All"],
  edMusicListen: ["Послушать начало", "Hear the opening"],
  edMusicPut: ["Вставить", "Use"],
  edMusicNow: ["Сейчас", "In use"],
  edMusicComposingShort: ["Сочиняю…", "Composing…"],
  edMusicListNote: ["Треки сочиняются прямо здесь под длину ролика, их можно ставить в любые ролики. ▶ играет начало.", "The tracks are composed right here to the video's length and may go into any video. ▶ plays the opening."],
  edMusicOwn: ["Своя музыка…", "Your music…"],
  edMusicComposing: ["Сочиняю музыку…", "Composing the music…"],
  edMusicDone: ["Музыка готова", "The music is ready"],
  edAddSpot: ["Прожектор", "Spotlight"],
  edSpotPop: ["ПРОЖЕКТОР", "SPOTLIGHT"],
  edSpotNote: ["Вокруг курсора темнее, пока идёт этот кусок", "Darker around the cursor while this piece plays"],
  edSpotAmount: ["Сила", "Strength"],
  edTilt_right: ["Вправо", "Right"],
  edTilt_left: ["Влево", "Left"],
  edTilt_top: ["Назад", "Back"],
  edTilt_bottom: ["Вперёд", "Forward"],
  edTilt_follow: ["За курсором", "With the cursor"],
  edBgBase: ["Основа", "Base"],
  edBgReset: ["Сбросить", "Reset"],
  edFilter: ["Фильтр", "Filter"],
  edFilterAmount: ["Сила", "Strength"],
  edCursorHalo: ["Ореол под курсором", "A halo under the cursor"],
  edClean: ["Убрать шум (микрофон, голос)", "Remove noise (microphone, voice)"],
  edCleaning: ["Чищу звук…", "Cleaning the sound…"],
  edCleaned: ["Звук очищен: шум убран, гул ниже 80 Гц срезан", "The sound is clean: noise down, the hum under 80 Hz cut"],
  edCleanNone: ["Шум убирается с микрофона и озвучки, а их в этой записи нет", "Noise comes off the microphone and the narration; this recording has neither"],
  edPausesFind: ["Найти паузы", "Find pauses"],
  edPausesLine: ["Места, где тихо и ничего не происходит: ни кликов, ни клавиш, курсор стоит", "Stretches where it is quiet and nothing happens: no clicks, no keys, the cursor still"],
  edPausesNone: ["Пауз не нашлось", "No pauses found"],
  edPausesFound: ["Найдено пауз: {0}, всего {1} с", "Pauses found: {0}, {1} s in all"],
  edPausesDoCut: ["Вырезать", "Cut out"],
  edPausesDoSpeed: ["Ускорить 4×", "Speed up 4×"],
  edPausesCut: ["Вырезано пауз: {0}", "Pauses cut: {0}"],
  edPausesSped: ["Ускорено пауз: {0}", "Pauses sped up: {0}"],
  edCards: ["Заставки", "Title cards"],
  edCardIntro: ["В начале", "At the start"],
  edCardOutro: ["В конце", "At the end"],
  edCardThanks: ["Спасибо за просмотр", "Thanks for watching"],
  edCardTitle: ["Заголовок", "Title"],
  edCardSub: ["Строка под ним", "A line under it"],
  edCardDur: ["Длина", "Length"],
  edCardLook: ["Показать на превью", "Show on the preview"],
  exCopy: ["Копировать", "Copy"],
  exCopied: ["Видео в буфере: вставь его в чат или папку", "The video is on the clipboard: paste it into a chat or a folder"],
  edZoomOut: ["Таймлайн мельче (Ctrl + колесо)", "Timeline smaller (Ctrl + wheel)"],
  edZoomIn: ["Таймлайн крупнее (Ctrl + колесо)", "Timeline bigger (Ctrl + wheel)"],
  edKeysShow: ["Клавиши на экране", "Keys on screen"],
  edKeysNone: ["В этой записи нажатий нет (или клавиши были выключены)", "No presses in this recording (or keys were off)"],
  edSubs: ["Субтитры", "Subtitles"],
  edSubsMake: ["Распознать речь", "Recognize speech"],
  edSubsAgain: ["Распознать заново", "Recognize again"],
  edSubsRunning: ["Распознаю речь… {0}", "Recognizing speech… {0}"],
  edSubsHow: ["Способ: {0}.", "The way: {0}."],
  edSubsNotReady: ["{0}: ещё не настроено.", "{0}: not set up yet."],
  edSubsSetup: ["Настроить", "Set up"],
  edSubsLocal: ["локально, модель {0}", "locally, model {0}"],
  edSubsNone: ["Речи не нашлось", "No speech found"],
  edSubsShow: ["Показывать в видео", "Show in the video"],
  edSubsSize: ["Размер", "Size"],
  edSubsBottom: ["Снизу", "Bottom"],
  edSubsTop: ["Сверху", "Top"],
  exSrt: ["Субтитры файлом .srt рядом", "Subtitles as an .srt file beside"],
  edTilt: ["Наклон 3D", "3D tilt"],
  edAddVoice: ["Голос", "Voice"],
  edVoiceStop: ["Стоп", "Stop"],
  edVoiceOn: ["Идёт запись голоса: говори. V или Esc остановит", "Recording your voice: speak. V or Esc stops it"],
  edTrackVoice: ["Голос", "Voice"],
  edVoicePop: ["Голос", "Voice"],
  edVoiceVol: ["Голос", "Voice"],
  edSeconds: ["с", "s"],
  edPresetSave: ["Сохранить вид", "Save the look"],
  edPresetName: ["Название вида", "The look's name"],
  edPresetSaved: ["Вид «{0}» сохранён", "The look «{0}» is saved"],
  edPresetDelete: ["Убрать", "Remove"],
  exLoudness: ["Выровнять громкость", "Even out the loudness"],
  exLoudnessNote: ["До −14 LUFS, как на YouTube: тихое станет громче, пики не зашкалят", "To −14 LUFS, as on YouTube: quiet sound comes up, peaks stay in"],
  edCamShow: ["Показывать камеру", "Show the camera"],
  edCamRound: ["Круглая", "Round"],
  edCamSize: ["Размер", "Size"],
  edCamCorner: ["Угол", "Corner"],
  edToHub: ["К списку записей (проект сохранится)", "To the list of recordings (the project is saved)"],
  edBusyExport: ["Идёт экспорт: дождитесь его или отмените", "An export is running: wait for it or cancel it"],
  edFrame: ["РАМКА", "FRAME"],
  edPadding: ["Отступ", "Padding"],
  edRadius: ["Скругление", "Corners"],
  edShadow: ["Тень", "Shadow"],
  edCursor: ["КУРСОР", "CURSOR"],
  edCursorShow: ["Показывать курсор", "Show the cursor"],
  edCursorSize: ["Размер", "Size"],
  edCursorSmooth: ["Плавность", "Smoothing"],
  edClickRing: ["Кольца кликов", "Click rings"],
  edClickBounce: ["Пружинка при клике", "Bounce on click"],
  edCursorHide: ["Прятать, когда стоит", "Hide when still"],
  edZoom: ["ЗУМ", "ZOOM"],
  edZoomDepth: ["Глубина автозума", "Auto-zoom depth"],
  edZoomAgain: ["Расставить автозум заново", "Auto-zoom again"],
  edZoomLine: ["Тяни по дорожке «Зум», чтобы добавить. Щелчок по блоку открывает его настройки.", "Drag along the «Zoom» track to add one. A click on a block opens its settings."],
  edZoomNone: ["Кликов нет: автозуму не за что зацепиться.", "No clicks: nothing for auto-zoom to hold on to."],
  edSound: ["ЗВУК", "SOUND"],
  edNotRecorded: ["не записан", "not recorded"],
  edFormat: ["ФОРМАТ", "FORMAT"],
  edAsIs: ["Как есть", "As is"],
  edAddZoom: ["Зум здесь", "Zoom here"],
  edAddCut: ["Вырезать", "Cut"],
  edUndo: ["Отменить", "Undo"],
  edRedo: ["Вернуть", "Redo"],
  edTrackVideo: ["Видео", "Video"],
  edTrackZoom: ["Зум", "Zoom"],
  edTrackCut: ["Вырезать", "Cut"],
  edZoomPop: ["ЗУМ", "ZOOM"],
  edDepth: ["Глубина", "Depth"],
  edFollow: ["Следить за курсором", "Follow the cursor"],
  edCentre: ["Центр: щёлкни по превью", "Centre: click the preview"],
  edDelete: ["Удалить", "Delete"],
  edCutPop: ["ВЫРЕЗАНО", "CUT OUT"],
  edRestore: ["Вернуть кусок", "Put it back"],
  // the export
  exTitle: ["ЭКСПОРТ", "EXPORT"],
  exFormat: ["Формат", "Format"],
  exSize: ["Размер", "Size"],
  exFps: ["Кадров в с", "Frames/s"],
  exSource: ["Исходный", "Source"],
  exWhere: ["Куда", "Where"],
  exSave: ["Сохранить", "Save"],
  exSaving: ["Сохраняется", "Saving"],
  exWhat: ["Что сохранить", "What to save"],
  exWhatEdit: ["С монтажом", "Edited"],
  exWhatRaw: ["Без монтажа", "Unedited"],
  exWhatBoth: ["Оба", "Both"],
  exRawNote: ["Без монтажа: запись как есть, без фона, зума, вырезок, музыки, надписей и субтитров. Курсор там, где был, звук как записан.", "Unedited: the recording as it is, without background, zoom, cuts, music, notes or subtitles. The cursor where it was, the sound as recorded."],
  exRawName: ["без монтажа", "unedited"],
  exOpenRaw: ["Открыть без монтажа", "Open the unedited"],
  exLeft: ["осталось {0}", "{0} left"],
  exCancel: ["Отменить", "Cancel"],
  exDone: ["Готово", "Done"],
  exOpen: ["Открыть", "Open"],
  exShow: ["Показать в папке", "Show in folder"],
  exAgain: ["Ещё раз", "Again"],
  exFailed: ["Экспорт не получился", "The export failed"],
  exLength: ["{0}, {1}", "{0}, {1}"],
} as const;

export type Key = keyof typeof D;

let lang: Lang = typeof navigator !== "undefined" && navigator.language?.toLowerCase().startsWith("ru") ? "ru" : "en";

export function setLang(code: string | undefined): void {
  lang = code === "ru" ? "ru" : "en";
  if (typeof document !== "undefined") document.documentElement.lang = lang;
}

export function getLang(): Lang {
  return lang;
}

/** The word for `key`; `{0}`, `{1}` are filled from `args`. */
export function t(key: Key, ...args: Array<string | number>): string {
  const pair = D[key];
  const text: string = lang === "ru" ? pair[0] : pair[1];
  return args.reduce<string>((s, a, i) => s.replace(`{${i}}`, String(a)), text);
}

/** Every key has both languages and no «·» (the test checks it). */
export function missing(): string[] {
  return Object.entries(D)
    .filter(([, v]) => !v[0] || !v[1] || v[0].includes("·") || v[1].includes("·"))
    .map(([k]) => k);
}

/** Russian plural: 1 файл, 2 файла, 5 файлов. */
export function plural(n: number, one: string, few: string, many: string): string {
  const a = n % 10;
  const b = n % 100;
  return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
}

/** «3 записи» / «3 recordings». */
export function recordingsN(n: number): string {
  return lang === "ru" ? `${n} ${plural(n, "запись", "записи", "записей")}` : `${n} ${n === 1 ? "recording" : "recordings"}`;
}

/** «2,4 МБ» / «2.4 MB». */
export function size(bytes: number): string {
  const units = lang === "ru" ? ["Б", "КБ", "МБ", "ГБ"] : ["B", "KB", "MB", "GB"];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i += 1;
  }
  const num = i === 0 || v >= 100 ? String(Math.round(v)) : v.toFixed(1);
  return `${lang === "ru" ? num.replace(".", ",") : num} ${units[i]}`;
}

/** «1:05», «1:02:03». */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** «12 с» / «12 s». */
export function secs(n: number): string {
  return `${n} ${lang === "ru" ? "с" : "s"}`;
}

/** «14:32» today, «28.11» before. */
export function when(ms: number, now = Date.now()): string {
  const d = new Date(ms);
  const today = new Date(now);
  const same = d.getFullYear() === today.getFullYear() && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  const two = (n: number): string => String(n).padStart(2, "0");
  return same ? `${two(d.getHours())}:${two(d.getMinutes())}` : `${two(d.getDate())}.${two(d.getMonth() + 1)}`;
}

/** A long name cut in the middle, the end kept: «IMG_2026…_очень.webp». */
export function midEllipsis(name: string, max: number): string {
  if (name.length <= max) return name;
  const tail = Math.max(6, Math.floor(max * 0.4));
  return `${name.slice(0, max - tail - 1)}…${name.slice(-tail)}`;
}

export const baseName = (p: string): string => p.split(/[\\/]/).filter(Boolean).pop() ?? p;
export const dirName = (p: string): string => p.replace(/[\\/][^\\/]*$/, "");
export const extOf = (p: string): string => (/\.([a-z0-9]{1,6})$/i.exec(p)?.[1] ?? "").toUpperCase();
