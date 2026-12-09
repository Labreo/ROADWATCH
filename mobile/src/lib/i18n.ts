/**
 * App text in English, Hindi, Marathi and Konkani (Devanagari). The choice is kept on
 * the phone. Konkani and Marathi were written by us and still want a native speaker's
 * read; English is the fallback for any missing key.
 *
 *   const { t, lang } = useT();  t('ride.potholes')  t('report.people', { n: 3 })
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

export type Lang = 'en' | 'hi' | 'mr' | 'kok';
export const LANGS: { id: Lang; name: string; speech: string }[] = [
  { id: 'en', name: 'English', speech: 'en-IN' },
  { id: 'hi', name: 'हिन्दी', speech: 'hi-IN' },
  { id: 'mr', name: 'मराठी', speech: 'mr-IN' },
  // No Konkani voice ships on phones; Marathi's voice reads Devanagari Konkani well.
  { id: 'kok', name: 'कोंकणी', speech: 'mr-IN' },
];

const en = {
  'tab.index': 'Map', 'tab.ride': 'Ride', 'tab.reports': 'Reports', 'tab.city': 'City', 'tab.report': 'Report a road problem',

  'cat.pothole': 'Pothole', 'cat.paving_defect': 'Broken paving', 'cat.waterlogging': 'Waterlogging',
  'cat.missing_signage': 'Missing signage', 'cat.debris': 'Debris', 'cat.manhole_cover': 'Manhole cover',
  'cat.blocked_drain': 'Blocked drain', 'cat.fallen_tree': 'Fallen tree',

  'status.pending': 'Reported', 'status.routed': 'Sent to authority', 'status.in_progress': 'Being fixed',
  'status.resolved': 'Fixed', 'status.rejected': 'Declined',

  'stage.inspected': 'Inspected', 'stage.work_started': 'Work started', 'stage.base_layer': 'Base filled',
  'stage.surface_layer': 'Surfaced', 'stage.completed': 'Done',

  'new.title': 'Report a problem', 'new.photo': 'Take a photo', 'new.photoHint': 'Camera only, so the photo is from here and now',
  'new.speak': 'Speak', 'new.stop': 'Stop', 'new.speakHint': 'Say what is wrong, in any language',
  'new.recording': 'Recording… {s} s', 'new.voiceSaved': 'Voice note added ({s} s)', 'new.heard': 'We heard',
  'new.checking': 'Checking the photo…', 'new.what': 'What is it?', 'new.add': 'Anything to add? (optional)',
  'new.file': 'File report', 'new.filing': 'Filing…', 'new.locating': 'Finding your location…',
  'new.fakeTitle': 'This looks like a photo of a screen or an AI image',
  'new.fakeBody': 'It can still be filed, but it gets no AI priority until someone on site confirms it.',
  'new.aiCheck': 'AI check', 'new.severity': '{s} severity', 'new.size': 'About {w} m wide, {d} cm deep (estimate)',
  'new.already': 'Already reported?', 'new.same': 'Same: +1',
  'new.alreadyBody': '{n} open reports within 25 m. If it’s the same one, add yourself instead. Every extra person raises its priority.',
  'new.filed': 'Report filed', 'new.confirmed': 'Thanks for confirming',
  'new.filedBody': 'Report #{id} went to {who}, with a {h}-hour repair target. Follow it in Reports → Mine.',
  'new.nearPlace': 'Near {place}: priority raised and repair target shortened.',
  'new.view': 'View report', 'new.done': 'Done',

  'sev.emergency': 'Emergency', 'sev.high': 'High', 'sev.medium': 'Medium', 'sev.low': 'Low',

  'report.title': 'Report #{id}', 'report.metoo': 'I see it too: +1', 'report.fake': 'Marked fixed, but it isn’t',
  'report.rti': 'Draft an RTI request', 'report.listen': 'Listen', 'report.progress': 'Repair progress',
  'report.why': 'Why priority {p} of 5', 'report.base': 'Starts at {p} from how bad it looks',
  'report.people': '{n} people reported, rode over or confirmed it', 'report.person': '1 person reported, rode over or confirmed it', 'report.morePeople': 'More people → higher priority',
  'report.near': '{m} m from {place}', 'report.target': 'Repair target: {h} hours', 'report.overdue': 'Past its {h}-hour repair target',
  'report.cost': 'Fixing this costs the public about {r}', 'report.costEq': 'about {n} food-delivery orders',
  'report.warranty': 'Under warranty: the contractor must pay the {r}',
  'report.share': 'Send progress on WhatsApp', 'report.noUpdates': 'No repair updates yet.',
  'report.post': 'Post a repair update', 'report.stage': 'Stage', 'report.posting': 'Checking the photo…',

  'speak.status': 'Report {id}. {cat}. Status: {status}.', 'speak.priority': 'Priority {p} of 5.',
  'speak.people': '{n} people reported it.', 'speak.stage': 'Latest repair stage: {stage}.', 'speak.next': 'Next: {stage}.',

  'ride.potholes': 'Potholes this ride', 'ride.skipped': '{n} speed breakers skipped', 'ride.pothole': 'Pothole',
  'ride.breaker': 'Speed breaker, skipped', 'ride.start': 'Start a ride', 'ride.end': 'End ride and send', 'ride.speed': 'Speed',

  'city.language': 'Language', 'city.staff': 'Road engineer? Sign in',
};
export type Key = keyof typeof en;

const hi: Partial<Record<Key, string>> = {
  'tab.index': 'नक्शा', 'tab.ride': 'सवारी', 'tab.reports': 'शिकायतें', 'tab.city': 'शहर', 'tab.report': 'सड़क की समस्या बताएं',
  'cat.pothole': 'गड्ढा', 'cat.paving_defect': 'टूटा फुटपाथ', 'cat.waterlogging': 'जलभराव', 'cat.missing_signage': 'साइन बोर्ड नहीं',
  'cat.debris': 'मलबा', 'cat.manhole_cover': 'मैनहोल ढक्कन', 'cat.blocked_drain': 'बंद नाली', 'cat.fallen_tree': 'गिरा पेड़',
  'status.pending': 'दर्ज', 'status.routed': 'विभाग को भेजी', 'status.in_progress': 'मरम्मत जारी', 'status.resolved': 'ठीक हो गया', 'status.rejected': 'अस्वीकार',
  'stage.inspected': 'जांच हुई', 'stage.work_started': 'काम शुरू', 'stage.base_layer': 'नींव भरी', 'stage.surface_layer': 'डामर बिछा', 'stage.completed': 'पूरा',
  'new.title': 'समस्या बताएं', 'new.photo': 'फोटो लें', 'new.photoHint': 'सिर्फ कैमरा, ताकि फोटो अभी और यहीं की हो',
  'new.speak': 'बोलें', 'new.stop': 'रोकें', 'new.speakHint': 'किसी भी भाषा में बताएं क्या खराब है',
  'new.recording': 'रिकॉर्डिंग… {s} से.', 'new.voiceSaved': 'आवाज़ जुड़ी ({s} से.)', 'new.heard': 'हमने सुना',
  'new.checking': 'फोटो जांच रहे हैं…', 'new.what': 'यह क्या है?', 'new.add': 'कुछ और? (ज़रूरी नहीं)',
  'new.file': 'शिकायत भेजें', 'new.filing': 'भेज रहे हैं…', 'new.locating': 'आपकी जगह ढूंढ रहे हैं…',
  'new.fakeTitle': 'यह स्क्रीन की फोटो या AI से बनी तस्वीर लगती है',
  'new.fakeBody': 'फिर भी भेज सकते हैं, पर मौके पर कोई पुष्टि करे तब तक AI प्राथमिकता नहीं मिलेगी।',
  'new.aiCheck': 'AI जांच', 'new.severity': '{s} गंभीरता', 'new.size': 'लगभग {w} मी चौड़ा, {d} सेमी गहरा (अनुमान)',
  'new.already': 'पहले से दर्ज?', 'new.same': 'वही है: +1',
  'new.alreadyBody': '25 मी के अंदर {n} खुली शिकायतें। वही है तो उसमें जुड़ें। हर नया व्यक्ति प्राथमिकता बढ़ाता है।',
  'new.filed': 'शिकायत दर्ज', 'new.confirmed': 'पुष्टि के लिए धन्यवाद',
  'new.filedBody': 'शिकायत #{id} {who} को भेजी गई, मरम्मत का लक्ष्य {h} घंटे। शिकायतें → मेरी में देखें।',
  'new.nearPlace': '{place} के पास: प्राथमिकता बढ़ी, मरम्मत का समय घटा।',
  'new.view': 'शिकायत देखें', 'new.done': 'हो गया',
  'sev.emergency': 'आपात', 'sev.high': 'ज़्यादा', 'sev.medium': 'मध्यम', 'sev.low': 'कम',
  'report.title': 'शिकायत #{id}', 'report.metoo': 'मुझे भी दिखा: +1', 'report.fake': 'ठीक बताया, पर ठीक नहीं हुआ',
  'report.rti': 'RTI आवेदन बनाएं', 'report.listen': 'सुनें', 'report.progress': 'मरम्मत की प्रगति',
  'report.why': 'प्राथमिकता 5 में से {p} क्यों', 'report.base': 'हालत देखकर {p} से शुरू',
  'report.people': '{n} लोगों ने बताया, गुज़रे या पुष्टि की', 'report.morePeople': 'ज़्यादा लोग → ज़्यादा प्राथमिकता',
  'report.near': '{place} से {m} मी', 'report.target': 'मरम्मत का लक्ष्य: {h} घंटे', 'report.overdue': '{h} घंटे का लक्ष्य निकल गया',
  'report.cost': 'इसे ठीक करने में जनता का लगभग {r} लगेगा', 'report.costEq': 'लगभग {n} फूड-डिलीवरी ऑर्डर',
  'report.warranty': 'वारंटी में है: {r} ठेकेदार को देना होगा',
  'report.share': 'WhatsApp पर प्रगति भेजें', 'report.noUpdates': 'अभी मरम्मत की कोई खबर नहीं।',
  'speak.status': 'शिकायत {id}. {cat}. स्थिति: {status}.', 'speak.priority': 'प्राथमिकता 5 में से {p}.',
  'speak.people': '{n} लोगों ने बताया.', 'speak.stage': 'मरम्मत का ताज़ा चरण: {stage}.', 'speak.next': 'अगला: {stage}.',
  'ride.potholes': 'इस सवारी के गड्ढे', 'ride.skipped': '{n} स्पीड ब्रेकर छोड़े', 'ride.pothole': 'गड्ढा',
  'ride.breaker': 'स्पीड ब्रेकर, छोड़ा', 'ride.start': 'सवारी शुरू करें', 'ride.end': 'सवारी खत्म करें और भेजें', 'ride.speed': 'रफ़्तार',
  'city.language': 'भाषा', 'city.staff': 'सड़क इंजीनियर? साइन इन करें',
};

const mr: Partial<Record<Key, string>> = {
  'tab.index': 'नकाशा', 'tab.ride': 'प्रवास', 'tab.reports': 'तक्रारी', 'tab.city': 'शहर', 'tab.report': 'रस्त्याची समस्या सांगा',
  'cat.pothole': 'खड्डा', 'cat.paving_defect': 'तुटलेला फुटपाथ', 'cat.waterlogging': 'पाणी साचले', 'cat.missing_signage': 'फलक नाही',
  'cat.debris': 'राडारोडा', 'cat.manhole_cover': 'मॅनहोलचे झाकण', 'cat.blocked_drain': 'तुंबलेले गटार', 'cat.fallen_tree': 'पडलेले झाड',
  'status.pending': 'नोंदवली', 'status.routed': 'विभागाकडे पाठवली', 'status.in_progress': 'दुरुस्ती सुरू', 'status.resolved': 'दुरुस्त झाले', 'status.rejected': 'नाकारली',
  'stage.inspected': 'पाहणी झाली', 'stage.work_started': 'काम सुरू', 'stage.base_layer': 'खडी भरली', 'stage.surface_layer': 'डांबर टाकले', 'stage.completed': 'पूर्ण',
  'new.title': 'समस्या सांगा', 'new.photo': 'फोटो काढा', 'new.photoHint': 'फक्त कॅमेरा, म्हणजे फोटो आत्ता आणि इथलाच',
  'new.speak': 'बोला', 'new.stop': 'थांबा', 'new.speakHint': 'कोणत्याही भाषेत सांगा काय बिघडले आहे',
  'new.recording': 'रेकॉर्डिंग… {s} से.', 'new.voiceSaved': 'आवाज जोडला ({s} से.)', 'new.heard': 'आम्ही ऐकले',
  'new.checking': 'फोटो तपासत आहोत…', 'new.what': 'हे काय आहे?', 'new.add': 'आणखी काही? (ऐच्छिक)',
  'new.file': 'तक्रार पाठवा', 'new.filing': 'पाठवत आहोत…', 'new.locating': 'तुमचे ठिकाण शोधत आहोत…',
  'new.fakeTitle': 'हा स्क्रीनचा फोटो किंवा AI ने बनवलेले चित्र वाटते',
  'new.fakeBody': 'तरीही पाठवता येईल, पण जागेवर कोणी खात्री करेपर्यंत AI प्राधान्य मिळणार नाही.',
  'new.aiCheck': 'AI तपासणी', 'new.severity': '{s} तीव्रता', 'new.size': 'सुमारे {w} मी रुंद, {d} सेमी खोल (अंदाज)',
  'new.already': 'आधीच नोंदवले?', 'new.same': 'तोच: +1',
  'new.alreadyBody': '25 मी मध्ये {n} उघड्या तक्रारी. तोच असेल तर त्यात सामील व्हा. प्रत्येक नवीन व्यक्ती प्राधान्य वाढवते.',
  'new.filed': 'तक्रार नोंदवली', 'new.confirmed': 'खात्री केल्याबद्दल धन्यवाद',
  'new.filedBody': 'तक्रार #{id} {who} कडे गेली, दुरुस्तीचे लक्ष्य {h} तास. तक्रारी → माझ्या मध्ये पाहा.',
  'new.nearPlace': '{place} जवळ: प्राधान्य वाढले, दुरुस्तीचा वेळ कमी केला.',
  'new.view': 'तक्रार पाहा', 'new.done': 'झाले',
  'sev.emergency': 'आणीबाणी', 'sev.high': 'जास्त', 'sev.medium': 'मध्यम', 'sev.low': 'कमी',
  'report.title': 'तक्रार #{id}', 'report.metoo': 'मलाही दिसले: +1', 'report.fake': 'दुरुस्त दाखवले, पण झाले नाही',
  'report.rti': 'माहिती अधिकार अर्ज तयार करा', 'report.listen': 'ऐका', 'report.progress': 'दुरुस्तीची प्रगती',
  'report.why': 'प्राधान्य 5 पैकी {p} का', 'report.base': 'स्थिती पाहून {p} पासून सुरुवात',
  'report.people': '{n} जणांनी नोंदवले, त्यावरून गेले किंवा खात्री केली', 'report.morePeople': 'जास्त लोक → जास्त प्राधान्य',
  'report.near': '{place} पासून {m} मी', 'report.target': 'दुरुस्तीचे लक्ष्य: {h} तास', 'report.overdue': '{h} तासांचे लक्ष्य उलटले',
  'report.cost': 'हे दुरुस्त करायला जनतेचे सुमारे {r} लागतील', 'report.costEq': 'सुमारे {n} फूड-डिलिव्हरी ऑर्डर',
  'report.warranty': 'हमी कालावधीत: {r} कंत्राटदाराने भरायचे',
  'report.share': 'WhatsApp वर प्रगती पाठवा', 'report.noUpdates': 'अजून दुरुस्तीची बातमी नाही.',
  'speak.status': 'तक्रार {id}. {cat}. स्थिती: {status}.', 'speak.priority': 'प्राधान्य 5 पैकी {p}.',
  'speak.people': '{n} जणांनी नोंदवले.', 'speak.stage': 'दुरुस्तीचा ताजा टप्पा: {stage}.', 'speak.next': 'पुढे: {stage}.',
  'ride.potholes': 'या प्रवासातले खड्डे', 'ride.skipped': '{n} गतिरोधक वगळले', 'ride.pothole': 'खड्डा',
  'ride.breaker': 'गतिरोधक, वगळला', 'ride.start': 'प्रवास सुरू करा', 'ride.end': 'प्रवास संपवा आणि पाठवा', 'ride.speed': 'वेग',
  'city.language': 'भाषा', 'city.staff': 'रस्ते अभियंता? साइन इन करा',
};

const kok: Partial<Record<Key, string>> = {
  'tab.index': 'नकासो', 'tab.ride': 'प्रवास', 'tab.reports': 'कागाळी', 'tab.city': 'शार', 'tab.report': 'रस्त्याची अडचण सांगात',
  'cat.pothole': 'खड्डो', 'cat.paving_defect': 'मोडिल्लो फुटपाथ', 'cat.waterlogging': 'उदक सांचलां', 'cat.missing_signage': 'फलक ना',
  'cat.debris': 'कचरो-रेती', 'cat.manhole_cover': 'मॅनहोलाचें धांपण', 'cat.blocked_drain': 'आडायिल्लें गटार', 'cat.fallen_tree': 'पडिल्लें झाड',
  'status.pending': 'नोंद केल्या', 'status.routed': 'खात्याक धाडल्या', 'status.in_progress': 'दुरुस्ती चालू', 'status.resolved': 'दुरुस्त जालां', 'status.rejected': 'नाकारल्या',
  'stage.inspected': 'पळोवणी जाली', 'stage.work_started': 'काम सुरू', 'stage.base_layer': 'खडी भरली', 'stage.surface_layer': 'डांबर घालें', 'stage.completed': 'पुराय',
  'new.title': 'अडचण सांगात', 'new.photo': 'फोटो काडात', 'new.photoHint': 'फकत कॅमेरा, म्हळ्यार फोटो आतांचो आनी हांगाचोच',
  'new.speak': 'उलयात', 'new.stop': 'थांबयात', 'new.speakHint': 'खंयच्याय भाशेंत सांगात कितें बिघडलां',
  'new.recording': 'रेकॉर्डिंग… {s} से.', 'new.voiceSaved': 'आवाज जोडलो ({s} से.)', 'new.heard': 'आमी आयकलें',
  'new.checking': 'फोटो तपासतात…', 'new.what': 'हें कितें?', 'new.add': 'आनीक कितें? (गरज ना)',
  'new.file': 'कागाळ धाडात', 'new.filing': 'धाडटात…', 'new.locating': 'तुमची सुवात सोदतात…',
  'new.fakeTitle': 'हो स्क्रीनाचो फोटो वा AI न केल्लें चित्र दिसता',
  'new.fakeBody': 'तरी धाडूं येता, पूण सुवातेर कोणूय खात्री करीमेरेन AI प्राधान्य मेळचें ना.',
  'new.aiCheck': 'AI तपासणी', 'new.severity': '{s} गंभीरताय', 'new.size': 'सुमार {w} मी रुंद, {d} सेमी खोल (अदमास)',
  'new.already': 'आदींच नोंद केल्या?', 'new.same': 'तोच: +1',
  'new.alreadyBody': '25 मी भितर {n} उक्त्यो कागाळी. तोच जाल्यार तातूंत जोडात. दर एक नवो मनीस प्राधान्य वाडयता.',
  'new.filed': 'कागाळ नोंद जाली', 'new.confirmed': 'खात्री केल्ल्या खातीर देव बरें करूं',
  'new.filedBody': 'कागाळ #{id} {who} कडेन गेली, दुरुस्तेचें लक्ष्य {h} वरां. कागाळी → म्हजी हांगा पळयात.',
  'new.nearPlace': '{place} लागीं: प्राधान्य वाडलें, दुरुस्तेचो वेळ उणो केलो.',
  'new.view': 'कागाळ पळयात', 'new.done': 'जालें',
  'sev.emergency': 'आणीबाणी', 'sev.high': 'चड', 'sev.medium': 'मध्यम', 'sev.low': 'उणी',
  'report.title': 'कागाळ #{id}', 'report.metoo': 'म्हाकाय दिसलें: +1', 'report.fake': 'दुरुस्त म्हणलें, पूण जालें ना',
  'report.rti': 'माहिती हक्क अर्ज तयार करात', 'report.listen': 'आयकात', 'report.progress': 'दुरुस्तेची प्रगती',
  'report.why': 'प्राधान्य 5 तल्यान {p} कित्याक', 'report.base': 'स्थिती पळोवन {p} सावन सुरवात',
  'report.people': '{n} जाणांनी नोंद केली, वयल्यान गेले वा खात्री केली', 'report.morePeople': 'चड लोक → चड प्राधान्य',
  'report.near': '{place} सावन {m} मी', 'report.target': 'दुरुस्तेचें लक्ष्य: {h} वरां', 'report.overdue': '{h} वरांचें लक्ष्य उल्लंघलें',
  'report.cost': 'हें दुरुस्त करपाक लोकांचे सुमार {r} लागतले', 'report.costEq': 'सुमार {n} फूड-डिलिव्हरी ऑर्डर',
  'report.warranty': 'वॉरंटींत: {r} कंत्राटदारान भरपाक जाय',
  'report.share': 'WhatsApp चेर प्रगती धाडात', 'report.noUpdates': 'अजून दुरुस्तेची खबर ना.',
  'speak.status': 'कागाळ {id}. {cat}. स्थिती: {status}.', 'speak.priority': 'प्राधान्य 5 तल्यान {p}.',
  'speak.people': '{n} जाणांनी नोंद केली.', 'speak.stage': 'दुरुस्तेचो नवो टप्पो: {stage}.', 'speak.next': 'फुडें: {stage}.',
  'ride.potholes': 'ह्या प्रवासांतले खड्डे', 'ride.skipped': '{n} स्पीड ब्रेकर सोडले', 'ride.pothole': 'खड्डो',
  'ride.breaker': 'स्पीड ब्रेकर, सोडलो', 'ride.start': 'प्रवास सुरू करात', 'ride.end': 'प्रवास सोंपयात आनी धाडात', 'ride.speed': 'वेग',
  'city.language': 'भास', 'city.staff': 'रस्तो अभियंतो? साइन इन करात',
};

const DICT: Record<Lang, Partial<Record<Key, string>>> = { en, hi, mr, kok };
const KEY = 'app:lang';

let current: Lang = 'en';
const listeners = new Set<() => void>();

export async function loadLanguage() {
  const saved = (await AsyncStorage.getItem(KEY).catch(() => null)) as Lang | null;
  if (saved && saved in DICT) setLanguage(saved, false);
}

export function setLanguage(lang: Lang, persist = true) {
  current = lang;
  if (persist) AsyncStorage.setItem(KEY, lang).catch(() => undefined);
  listeners.forEach(l => l());
}

export function translate(lang: Lang, key: Key, vars?: Record<string, string | number>) {
  let s = DICT[lang][key] ?? en[key] ?? key;
  if (vars) for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  return s;
}

export function useT() {
  const lang = useSyncExternalStore(
    cb => { listeners.add(cb); return () => listeners.delete(cb); },
    () => current,
    () => current,
  );
  return {
    lang,
    speech: LANGS.find(l => l.id === lang)!.speech,
    t: (key: Key, vars?: Record<string, string | number>) => translate(lang, key, vars),
    /** Category, status or stage label, falling back to the raw value. */
    label: (kind: 'cat' | 'status' | 'stage' | 'sev', value: string) =>
      (`${kind}.${value}` in en ? translate(lang, `${kind}.${value}` as Key) : value),
  };
}
