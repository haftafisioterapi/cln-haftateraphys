import { eq } from 'drizzle-orm';
import { getDb } from '@/db';
import {
  appointments,
  consents,
  homeProgramItems,
  homePrograms,
  notifications,
  patientAssignments,
  patientIntakes,
  patients,
  profiles,
  therapistSchedules,
  therapyProgressRecords,
  treatmentPlans,
  users,
} from '@/db/schema';
import { getAuth } from '@/lib/auth';
import { CONSENT_POLICY_VERSION } from '@/lib/consent';

/**
 * Satu perintah untuk menyiapkan akun dummy terapis + pasien beserta isi
 * klinisnya (intake, rencana terapi, rekam SOAP, jadwal, home program,
 * consent, notifikasi).
 *
 * Semua identitas fiktif, email memakai domain non-routable `.test` sehingga
 * tidak pernah terkirim ke mailbox sungguhan. Jalankan lokal/dev saja:
 *
 *   pnpm db:seed:dummyClinic
 *
 * Bersihkan dengan `pnpm db:seed:dummy:removeAll`.
 */

type SessionSeed = {
  daysAgo: number;
  startTime: string;
  painScore: number;
  rangeOfMotionScore: number;
  strengthScore: number;
  functionScore: number;
  anamnesis: string;
  physicalExamination: string;
  diagnosis: string;
  treatment: string;
  evaluation: string;
  followUpPlan: string;
  summary: string;
};

type HomeProgramItemSeed = {
  name: string;
  instruction: string;
  sets: number | null;
  repetitions: number | null;
  durationSeconds: number | null;
  frequencyText: string;
  precaution: string;
};

type PatientSeed = {
  email: string;
  password: string;
  fullName: string;
  phone: string;
  gender: 'MALE' | 'FEMALE';
  dateOfBirth: string;
  occupation: string;
  addressLine: string;
  addressProvince: string;
  addressCity: string;
  emergencyContactName: string;
  emergencyContactRelationship: string;
  emergencyContactPhone: string;
  medicalRecordNumber: string;
  therapistEmail: string;
  caseStatus: 'INTAKE' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED';
  therapyGoal: string;
  therapyDiagnosisLabel: string;
  therapyFrequencyText: string;
  therapistNote: string;
  therapistNoteDaysAgo: number;
  nextTherapyInDays: number | null;
  intake: {
    status: 'SUBMITTED' | 'ACCEPTED';
    chiefComplaint: string;
    affectedArea: string;
    onsetDescription: string;
    triggeringEvent: string;
    aggravatingFactors: string;
    relievingFactors: string;
    dailyLimitations: string;
    previousInjuryHistory: string;
    surgeryHistory: string;
    relevantMedicalHistory: string;
    currentMedication: string;
    allergies: string;
    patientGoal: string;
    reviewMessage: string | null;
    submittedDaysAgo: number;
    reviewedDaysAgo: number | null;
  };
  sessions: SessionSeed[];
  upcoming: { inDays: number; startTime: string; type: 'INITIAL_ASSESSMENT' | 'THERAPY_SESSION' | 'FOLLOW_UP' | 'EVALUATION'; note: string } | null;
  treatmentPlan: {
    goals: string;
    interventions: string;
    reviewIntervalText: string;
    precautions: string;
    status: 'ACTIVE' | 'COMPLETED';
    activatedDaysAgo: number;
  } | null;
  homeProgram: {
    status: 'ACTIVE' | 'COMPLETED';
    items: HomeProgramItemSeed[];
  } | null;
  notifications: { title: string; message: string; actionUrl: string; isRead: boolean; daysAgo: number }[];
};

const DUMMY_DOMAIN = '@dummy.hafta.test';

const THERAPISTS = [
  {
    email: `therapist${DUMMY_DOMAIN}`,
    name: 'Dewi Lestari, S.Ft.',
    phone: '0811-0000-0002',
    password: 'DummyTherapist!2026',
  },
  {
    email: `therapist02${DUMMY_DOMAIN}`,
    name: 'Raka Pratama, S.Ft.',
    phone: '0811-0000-0102',
    password: 'DummyTherapist!2026',
  },
];

const PATIENTS: PatientSeed[] = [
  {
    email: `patient1${DUMMY_DOMAIN}`,
    password: 'DummyP1!2026',
    fullName: 'Ahmad Fauzi',
    phone: '0811-9900-0001',
    gender: 'MALE',
    dateOfBirth: '1990-05-12',
    occupation: 'Karyawan Swasta',
    addressLine: 'Jl. Melati No. 4, Sidoarjo',
    addressProvince: 'JAWA TIMUR',
    addressCity: 'KABUPATEN SIDOARJO',
    emergencyContactName: 'Siti Fauzi',
    emergencyContactRelationship: 'Istri',
    emergencyContactPhone: '0811-9900-1001',
    medicalRecordNumber: 'MR-2026-1001',
    therapistEmail: THERAPISTS[0].email,
    caseStatus: 'ACTIVE',
    therapyGoal:
      'Menurunkan nyeri punggung bawah hingga skala 1, memperbaiki postur duduk kerja, dan kembali berolahraga lari tanpa keluhan.',
    therapyDiagnosisLabel: 'Mechanical Low Back Pain e.c. Postural Strain Lumbal',
    therapyFrequencyText: '2x Seminggu',
    therapistNote:
      'Nyeri menurun dari 7 ke 2. Fleksibilitas lumbal dan kekuatan core meningkat. Lanjutkan home program, evaluasi ergonomi meja kerja pada sesi berikutnya.',
    therapistNoteDaysAgo: 14,
    nextTherapyInDays: 3,
    intake: {
      status: 'ACCEPTED',
      chiefComplaint:
        'Nyeri tumpul pinggang bawah yang menjalar ke bokong setelah duduk lama, disertai pegal tegang di tengkuk.',
      affectedArea: 'Punggung bawah (lumbosacral L4-S1)',
      onsetDescription: 'Dirasakan sejak 4 bulan lalu dan memberat dalam 3 minggu terakhir.',
      triggeringEvent: 'Duduk bekerja 8-10 jam per hari tanpa kursi ergonomis.',
      aggravatingFactors: 'Duduk lebih dari 45 menit, membungkuk, dan mengangkat beban.',
      relievingFactors: 'Berbaring dengan bantal penopang, kompres hangat, dan jalan santai.',
      dailyLimitations: 'Sulit fokus bekerja lebih dari 1 jam dan sulit membungkuk memakai sepatu.',
      previousInjuryHistory: 'Spasme punggung bawah 2 tahun lalu setelah mengangkat koper.',
      surgeryHistory: 'Tidak pernah menjalani operasi.',
      relevantMedicalHistory: 'Tidak ada diabetes/hipertensi, tidak ada baal menjalar ke tungkai.',
      currentMedication: 'Paracetamol 500 mg hanya bila nyeri mengganggu.',
      allergies: 'Tidak ada alergi obat maupun makanan.',
      patientGoal: 'Nyeri hilang, postur kerja membaik, dan bisa lari akhir pekan tanpa cemas kambuh.',
      reviewMessage:
        'Intake diverifikasi. Indikasi mechanical low back pain dengan postural strain. Program: manual therapy, modalitas pereda nyeri, stretching, dan penguatan core stability.',
      submittedDaysAgo: 57,
      reviewedDaysAgo: 56,
    },
    sessions: [
      {
        daysAgo: 56,
        startTime: '09:30',
        painScore: 7,
        rangeOfMotionScore: 4,
        strengthScore: 5,
        functionScore: 4,
        anamnesis:
          'Nyeri pinggang bawah 7/10 memburuk setelah duduk coding 8 jam. Pinggang kaku saat bangun tidur dan sulit membungkuk memakai sepatu.',
        physicalExamination:
          'Inspeksi: flat back dengan protraksi bahu. Palpasi: spasme m. erector spinae L3-L5 dan m. quadratus lumborum. Fleksi lumbal terbatas (finger-to-floor 25 cm). SLR negatif bilateral. MMT transversus abdominis 3/5.',
        diagnosis: 'Mechanical Low Back Pain e.c. Postural Strain & Myofascial Trigger Point Lumbal.',
        treatment:
          'Hot pack lumbal 15 menit, TENS 100 Hz 15 menit, myofascial release erector spinae dan gluteal, edukasi pelvic tilt.',
        evaluation: 'Nyeri turun dari 7 ke 5 setelah modalitas dan manual therapy.',
        followUpPlan: 'Terapi 2x/minggu, hindari angkat beban >5 kg, alarm peregangan tiap 45 menit.',
        summary: 'Sesi 1 (Asesmen Awal): nyeri 7→5, pasien memahami posisi istirahat yang benar.',
      },
      {
        daysAgo: 42,
        startTime: '10:00',
        painScore: 5,
        rangeOfMotionScore: 6,
        strengthScore: 6,
        functionScore: 6,
        anamnesis:
          'Nyeri pinggang berkurang, tetapi leher dan pundak kanan tegang karena lembur. Nyeri pinggang muncul bila duduk lebih dari 90 menit.',
        physicalExamination:
          'Spasme lumbal berkurang. Trigger point m. trapezius upper dextra dan m. levator scapulae. Finger-to-floor 15 cm. Rotasi leher kanan terbatas di akhir lingkup gerak.',
        diagnosis: 'Resolusi parsial lumbar sprain disertai upper cross syndrome ringan.',
        treatment:
          'Ultrasound m. trapezius upper dextra (1 MHz, 1,2 W/cm², 7 menit), friction massage, stretching hamstring dan piriformis, chin tuck.',
        evaluation: 'Nyeri lumbal stabil menurun, kaku leher teratasi sebagian.',
        followUpPlan: 'Lanjutkan latihan leher mandiri di kantor dan jaga hidrasi.',
        summary: 'Sesi 2: VAS 5, keluhan leher membaik setelah US dan stretching.',
      },
      {
        daysAgo: 28,
        startTime: '09:30',
        painScore: 3,
        rangeOfMotionScore: 7,
        strengthScore: 7,
        functionScore: 7,
        anamnesis:
          'Pasien lebih nyaman duduk bekerja. Nyeri hanya timbul bila duduk lebih dari 2 jam tanpa jeda. Leher sudah tidak kaku.',
        physicalExamination:
          'Palpasi erector spinae lunak, trigger point minimal. ROM lumbal fleksi penuh tanpa nyeri tajam. MMT core stability 4/5 (plank lutut 20 detik).',
        diagnosis: 'Mechanical low back pain fase rehabilitasi penguatan, progresif membaik.',
        treatment:
          'TENS conditioning, stabilisasi lumbal: cat-camel, bird-dog progression, bridging 3 set x 10 repetisi, edukasi aktivasi core saat duduk.',
        evaluation: 'Mobilitas dan kekuatan penopang punggung meningkat memuaskan.',
        followUpPlan: 'Tingkatkan durasi latihan mandiri, evaluasi fungsi duduk kerja sesi berikutnya.',
        summary: 'Sesi 3: mobilitas tulang belakang membaik, nyeri turun ke skala 3.',
      },
      {
        daysAgo: 14,
        startTime: '10:00',
        painScore: 2,
        rangeOfMotionScore: 9,
        strengthScore: 9,
        functionScore: 9,
        anamnesis:
          'Pasien mencoba jogging ringan 2 km tanpa nyeri pinggang. Nyeri leher nihil. Mampu bekerja 8 jam dengan jeda peregangan tiap 1 jam.',
        physicalExamination:
          'Postur lumbal lordosis fisiologis terjaga. Fleksibilitas dan kekuatan ekstremitas bawah simetris. Tes provokasi nyeri lumbal negatif. Plank 45 detik.',
        diagnosis: 'Postural strain & low back pain mendekati resolusi total.',
        treatment:
          'Postural re-education, latihan fungsional integratif (bodyweight squat dengan aktivasi core, deadbug), pemutakhiran home program.',
        evaluation: 'Target fungsional tercapai 90%, nyeri minimal saat kelelahan.',
        followUpPlan: 'Home program 3x/minggu, kontrol berkala 1 bulan atau bila kambuh.',
        summary: 'Sesi 4: nyeri VAS 2, pasien mandiri dan patuh menjalankan latihan rumah.',
      },
    ],
    upcoming: {
      inDays: 3,
      startTime: '10:00',
      type: 'FOLLOW_UP',
      note: 'Kontrol berkala, penyesuaian intensitas latihan mandiri. Mohon hadir 10 menit sebelum terapi.',
    },
    treatmentPlan: {
      goals:
        'Menurunkan nyeri lumbal ke ≤2/10, meningkatkan fleksibilitas lumbal dan kekuatan core, mengoreksi postur kerja.',
      interventions:
        'Manual therapy, TENS/hot pack, myofascial release, stabilisasi lumbal (bird-dog, bridging, deadbug), edukasi ergonomi.',
      reviewIntervalText: 'Evaluasi tiap 2 minggu',
      precautions: 'Hentikan latihan bila nyeri menusuk atau muncul baal menjalar ke tungkai.',
      status: 'ACTIVE',
      activatedDaysAgo: 55,
    },
    homeProgram: {
      status: 'ACTIVE',
      items: [
        {
          name: 'Cat-Camel Stretch',
          instruction:
            'Posisi merangkak. Lengkungkan punggung ke bawah saat tarik napas, lalu ke atas saat hembuskan napas. Lakukan lembut tanpa hentakan.',
          sets: 2,
          repetitions: 10,
          durationSeconds: null,
          frequencyText: '1-2x sehari (pagi dan sore)',
          precaution: 'Hentikan bila terasa nyeri menusuk tajam pada pinggang.',
        },
        {
          name: 'Bird-Dog Exercise',
          instruction:
            'Dari posisi merangkak, luruskan lengan kanan dan tungkai kiri bersamaan hingga sejajar lantai. Tahan 3-5 detik, ganti sisi.',
          sets: 3,
          repetitions: 8,
          durationSeconds: null,
          frequencyText: '1x sehari saat jeda kerja',
          precaution: 'Jaga panggul tetap datar, jangan biarkan perut melorot.',
        },
        {
          name: 'Pelvic Tilt',
          instruction:
            'Berbaring telentang dengan lutut ditekuk. Ratakan punggung bawah ke matras dengan mengencangkan otot perut bawah, tahan 5 detik.',
          sets: 2,
          repetitions: 12,
          durationSeconds: null,
          frequencyText: 'Setiap malam sebelum tidur',
          precaution: 'Bernapas normal, jangan menahan napas.',
        },
        {
          name: 'Chin Tuck & Upper Trapezius Stretch',
          instruction:
            'Duduk tegak, tarik dagu ke belakang (tahan 5 detik). Lanjutkan memiringkan kepala ke kiri dengan bantuan tangan untuk meregangkan pundak kanan (tahan 20 detik).',
          sets: 3,
          repetitions: 5,
          durationSeconds: null,
          frequencyText: 'Tiap 2 jam saat bekerja',
          precaution: 'Lakukan tarikan sangat lembut, jangan memaksakan gerakan.',
        },
      ],
    },
    notifications: [
      {
        title: 'Form Awal Disetujui',
        message:
          'Fisioterapis telah meninjau keluhan Anda dan menyetujui formulir awal. Program terapi siap dijalankan.',
        actionUrl: '/dashboard/intake',
        isRead: true,
        daysAgo: 56,
      },
      {
        title: 'Program Latihan Mandiri Baru',
        message: 'Fisioterapis menambahkan Cat-Camel, Bird-Dog, Pelvic Tilt, dan Chin Tuck ke program latihan Anda.',
        actionUrl: '/dashboard/exercises',
        isRead: false,
        daysAgo: 14,
      },
      {
        title: 'Catatan Perkembangan Terapi Tersedia',
        message: 'Ringkasan evaluasi sesi terakhir dan skor pemulihan Anda telah diperbarui.',
        actionUrl: '/dashboard/progress',
        isRead: false,
        daysAgo: 14,
      },
    ],
  },
  {
    email: `patient2${DUMMY_DOMAIN}`,
    password: 'DummyP2!2026',
    fullName: 'Maya Puspita',
    phone: '0811-9900-0002',
    gender: 'FEMALE',
    dateOfBirth: '1985-11-03',
    occupation: 'Ibu Rumah Tangga',
    addressLine: 'Perum Griya Asri Blok C2, Sidoarjo',
    addressProvince: 'JAWA TIMUR',
    addressCity: 'KABUPATEN SIDOARJO',
    emergencyContactName: 'Agus Puspita',
    emergencyContactRelationship: 'Suami',
    emergencyContactPhone: '0811-9900-1002',
    medicalRecordNumber: 'MR-2026-1002',
    therapistEmail: THERAPISTS[0].email,
    caseStatus: 'ACTIVE',
    therapyGoal:
      'Mengurangi kaku dan nyeri leher-bahu kanan, memperbaiki postur saat menyetrika, serta tidur nyenyak tanpa nyeri.',
    therapyDiagnosisLabel: 'Cervical Syndrome e.c. Upper Cross Syndrome & Myofascial Pain',
    therapyFrequencyText: '2x Seminggu',
    therapistNote:
      'ROM rotasi leher kanan meningkat, trigger point trapezius menurun. Pasien perlu melanjutkan chin tuck dan koreksi postur menyetrika.',
    therapistNoteDaysAgo: 17,
    nextTherapyInDays: 5,
    intake: {
      status: 'ACCEPTED',
      chiefComplaint: 'Nyeri leher dan bahu kanan yang terasa kaku, terutama pagi hari dan setelah menyetrika.',
      affectedArea: 'Leher kanan dan bahu kanan',
      onsetDescription: 'Sekitar 2 bulan terakhir, makin terasa dalam 1 bulan ini.',
      triggeringEvent: 'Posisi kepala menunduk lama saat menyetrika dan mengecek HP.',
      aggravatingFactors: 'Menoleh, menggendong anak, dan stres kerja rumah tangga.',
      relievingFactors: 'Kompres hangat dan pijat ringan.',
      dailyLimitations: 'Sulit tidur nyenyak dan mengangkat lengan ke atas.',
      previousInjuryHistory: 'Tidak ada cedera serius sebelumnya.',
      surgeryHistory: 'Operasi sesar 4 tahun lalu, sudah pulih baik.',
      relevantMedicalHistory: 'Hipertensi ringan terkontrol dengan pola makan.',
      currentMedication: 'Tidak ada obat rutin.',
      allergies: 'Alergi paracetamol (ruam ringan).',
      patientGoal: 'Leher dan bahu tidak kaku lagi serta bisa tidur nyaman.',
      reviewMessage:
        'Intake disetujui. Indikasi cervical syndrome dengan upper cross syndrome. Fokus terapi: mengurangi spasme, mobilitas servikal, dan koreksi postur.',
      submittedDaysAgo: 46,
      reviewedDaysAgo: 45,
    },
    sessions: [
      {
        daysAgo: 45,
        startTime: '13:00',
        painScore: 6,
        rangeOfMotionScore: 4,
        strengthScore: 5,
        functionScore: 5,
        anamnesis:
          'Nyeri leher kanan 6/10, kaku pagi hari, dan nyeri menjalar ke bahu kanan. Sulit mengangkat lengan melewati kepala.',
        physicalExamination:
          'Spasme m. trapezius upper dextra dan m. levator scapulae. Rotasi servikal kanan terbatas 45°. Tes Spurling negatif. Postur forward head dengan bahu protraksi.',
        diagnosis: 'Cervical Syndrome e.c. Upper Cross Syndrome & Myofascial Trigger Point.',
        treatment:
          'Hot pack servikal 15 menit, TENS 15 menit, soft tissue release trapezius dan levator scapulae, traksi servikal manual ringan, edukasi chin tuck.',
        evaluation: 'Nyeri menurun dari 6 ke 4 setelah terapi, ROM rotasi bertambah.',
        followUpPlan: 'Terapi 2x/minggu, hindari menunduk >20 menit, kompres hangat di rumah.',
        summary: 'Sesi 1: spasme otot leher berkurang, pasien dapat menoleh lebih nyaman.',
      },
      {
        daysAgo: 31,
        startTime: '13:30',
        painScore: 4,
        rangeOfMotionScore: 6,
        strengthScore: 6,
        functionScore: 6,
        anamnesis:
          'Kaku pagi hari berkurang. Nyeri muncul bila menyetrika lebih dari 30 menit. Tidur lebih nyenyak.',
        physicalExamination:
          'Trigger point trapezius masih ada namun lebih lunak. Rotasi servikal kanan 60°, fleksi 45°. Kekuatan fleksor profunda leher 3+/5.',
        diagnosis: 'Cervical syndrome fase perbaikan dengan disfungsi postural residual.',
        treatment:
          'US kontinu trapezius kanan, friction massage, mobilisasi servikal grade II, latihan craniocervical flexion, scapular retraction dengan theraband.',
        evaluation: 'Perbaikan ROM dan penurunan nyeri bermakna.',
        followUpPlan: 'Lanjutkan latihan postur tiap 2 jam, evaluasi beban aktivitas rumah.',
        summary: 'Sesi 2: nyeri VAS 4, ROM rotasi kanan 60°, toleransi aktivitas meningkat.',
      },
      {
        daysAgo: 17,
        startTime: '13:00',
        painScore: 3,
        rangeOfMotionScore: 8,
        strengthScore: 8,
        functionScore: 8,
        anamnesis:
          'Nyeri hanya terasa ringan setelah menyetrika lama. Tidak lagi terbangun malam karena nyeri leher.',
        physicalExamination:
          'ROM servikal penuh dengan nyeri akhir gerak minimal. Trigger point minimal. Kekuatan scapular stabilizer 4/5. Postur kepala lebih netral.',
        diagnosis: 'Cervical syndrome dalam resolusi, kontrol postur membaik.',
        treatment:
          'Mobilisasi servikal grade III, stretching upper trapezius dan pectoralis, penguatan middle-lower trapezius, edukasi ergonomi menyetrika.',
        evaluation: 'Nyeri VAS 3, fungsi harian hampir normal.',
        followUpPlan: 'Turunkan frekuensi terapi menjadi 1x/minggu bila stabil, lanjutkan home exercise.',
        summary: 'Sesi 3: nyeri ringan, ROM penuh, pasien mandiri menjalankan koreksi postur.',
      },
    ],
    upcoming: {
      inDays: 5,
      startTime: '13:00',
      type: 'THERAPY_SESSION',
      note: 'Sesi lanjutan mobilisasi servikal dan penguatan scapular stabilizer.',
    },
    treatmentPlan: {
      goals:
        'Menurunkan nyeri leher ke ≤2/10, memulihkan ROM servikal penuh, memperbaiki postur kepala-bahu.',
      interventions:
        'Modalitas panas/US, soft tissue release, mobilisasi servikal, craniocervical flexion, scapular retraction, edukasi ergonomi.',
      reviewIntervalText: 'Evaluasi tiap 2 minggu',
      precautions: 'Hentikan bila muncul pusing berat, baal, atau nyeri menjalar ke lengan.',
      status: 'ACTIVE',
      activatedDaysAgo: 44,
    },
    homeProgram: {
      status: 'ACTIVE',
      items: [
        {
          name: 'Chin Tuck (Koreksi Postur Leher)',
          instruction:
            'Duduk tegak, tarik dagu lurus ke belakang tanpa menunduk. Tahan 5 detik lalu rileks. Rasakan otot depan leher bekerja.',
          sets: 3,
          repetitions: 10,
          durationSeconds: null,
          frequencyText: 'Tiap 2 jam saat menyetrika atau memegang HP',
          precaution: 'Jangan menunduk; gerakan hanya menarik dagu ke belakang.',
        },
        {
          name: 'Upper Trapezius Stretch',
          instruction:
            'Duduk tegak, miringkan kepala ke kiri dan tarik ringan dengan tangan kiri hingga terasa regangan di bahu kanan. Tahan 20 detik, ganti sisi.',
          sets: 3,
          repetitions: 3,
          durationSeconds: null,
          frequencyText: '2x sehari',
          precaution: 'Hentikan bila terasa nyeri tajam atau kesemutan.',
        },
        {
          name: 'Scapular Retraction dengan Theraband',
          instruction:
            'Pegang theraband dengan kedua tangan di depan dada. Tarik kedua bahu ke belakang dan rapatkan tulang belikat, tahan 3 detik.',
          sets: 3,
          repetitions: 12,
          durationSeconds: null,
          frequencyText: '1x sehari',
          precaution: 'Jangan mengangkat bahu saat menarik band.',
        },
      ],
    },
    notifications: [
      {
        title: 'Form Awal Disetujui',
        message: 'Fisioterapis menyetujui formulir awal Anda dan menyusun rencana terapi leher-bahu.',
        actionUrl: '/dashboard/intake',
        isRead: true,
        daysAgo: 45,
      },
      {
        title: 'Jadwal Terapi Berikutnya',
        message: 'Sesi terapi lanjutan Anda telah dijadwalkan. Mohon hadir 10 menit lebih awal.',
        actionUrl: '/dashboard/appointments',
        isRead: false,
        daysAgo: 2,
      },
    ],
  },
  {
    email: `patient3${DUMMY_DOMAIN}`,
    password: 'DummyP3!2026',
    fullName: 'Rizky Pratama',
    phone: '0811-9900-0003',
    gender: 'MALE',
    dateOfBirth: '1998-02-21',
    occupation: 'Mahasiswa',
    addressLine: 'Jl. Kenanga No. 21, Surabaya',
    addressProvince: 'JAWA TIMUR',
    addressCity: 'KOTA SURABAYA',
    emergencyContactName: 'Budi Pratama',
    emergencyContactRelationship: 'Ayah',
    emergencyContactPhone: '0811-9900-1003',
    medicalRecordNumber: 'MR-2026-1003',
    therapistEmail: THERAPISTS[1].email,
    caseStatus: 'ACTIVE',
    therapyGoal:
      'Memulihkan stabilitas pergelangan kaki kanan, kembali bermain futsal tanpa nyeri, dan mencegah cedera berulang.',
    therapyDiagnosisLabel: 'Lateral Ankle Sprain Grade II Dextra (fase subakut)',
    therapyFrequencyText: '2x Seminggu',
    therapistNote:
      'Edema sudah tidak ada, ROM inversi-eversi membaik. Latihan proprioception ditingkatkan ke single-leg balance dengan mata tertutup. Belum diizinkan sprint penuh.',
    therapistNoteDaysAgo: 7,
    nextTherapyInDays: 2,
    intake: {
      status: 'ACCEPTED',
      chiefComplaint: 'Nyeri pergelangan kaki kanan saat berjalan dan bengkak setelah bermain futsal.',
      affectedArea: 'Pergelangan kaki kanan (ligamentum talofibular anterior)',
      onsetDescription: 'Terjadi 5 minggu lalu saat mendarat setelah melompat.',
      triggeringEvent: 'Inversi mendadak saat mendarat dari lompatan dalam permainan futsal.',
      aggravatingFactors: 'Berlari, naik-turun tangga, dan berputar mendadak.',
      relievingFactors: 'Elevasi kaki, kompres es, dan istirahat.',
      dailyLimitations: 'Tidak bisa ikut latihan futsal dan kesulitan menaiki tangga kampus.',
      previousInjuryHistory: 'Pernah keseleo pergelangan kaki kiri 2 tahun lalu.',
      surgeryHistory: 'Tidak ada operasi.',
      relevantMedicalHistory: 'Tidak ada penyakit kronis.',
      currentMedication: 'Ibuprofen bila nyeri, tidak rutin.',
      allergies: 'Tidak ada alergi obat.',
      patientGoal: 'Bisa kembali berlari dan bermain futsal tanpa nyeri.',
      reviewMessage:
        'Intake disetujui. Lateral ankle sprain grade II fase subakut. Fokus: kontrol edema, mobilisasi, penguatan peroneus, dan proprioception.',
      submittedDaysAgo: 36,
      reviewedDaysAgo: 35,
    },
    sessions: [
      {
        daysAgo: 35,
        startTime: '09:00',
        painScore: 6,
        rangeOfMotionScore: 4,
        strengthScore: 4,
        functionScore: 4,
        anamnesis:
          'Nyeri pergelangan kaki kanan 6/10 saat menapak, masih bengkak ringan di sisi luar. Takut menapak penuh.',
        physicalExamination:
          'Edema minimal pada maleolus lateral. Nyeri tekan ligamentum talofibular anterior. ROM inversi terbatas. Anterior drawer test ringan positif. Single-leg balance 5 detik.',
        diagnosis: 'Lateral ankle sprain grade II dextra fase subakut.',
        treatment:
          'Kompres dingin 10 menit, US pulsed, friction massage ligamentum, mobilisasi talocrural, latihan ROM ankle alphabet, edukasi protected weight bearing.',
        evaluation: 'Nyeri turun ke 4 setelah terapi, pasien lebih percaya diri menapak.',
        followUpPlan: 'Latihan ROM dan penguatan isometrik di rumah, hindari lompatan dulu.',
        summary: 'Sesi 1: edema terkontrol, nyeri 6→4, mulai mobilisasi aktif.',
      },
      {
        daysAgo: 21,
        startTime: '09:30',
        painScore: 3,
        rangeOfMotionScore: 6,
        strengthScore: 6,
        functionScore: 6,
        anamnesis:
          'Bengkak hilang. Nyeri hanya saat naik tangga atau berjalan jauh. Sudah bisa berjalan normal tanpa pincang.',
        physicalExamination:
          'ROM dorsofleksi 10°, plantarfleksi 40°. Kekuatan evertor 3+/5. Single-leg balance 15 detik. Anterior drawer test negatif.',
        diagnosis: 'Lateral ankle sprain grade II fase pemulihan, stabilitas membaik.',
        treatment:
          'Theraband eversion 3 set x 15, calf stretch, single-leg balance di permukaan datar, latihan pola jalan.',
        evaluation: 'Kekuatan dan stabilitas meningkat, nyeri VAS 3.',
        followUpPlan: 'Tingkatkan latihan proprioception, mulai jogging ringan bila nyeri ≤2.',
        summary: 'Sesi 2: nyeri VAS 3, pasien bisa berjalan normal tanpa pincang.',
      },
      {
        daysAgo: 7,
        startTime: '09:00',
        painScore: 2,
        rangeOfMotionScore: 8,
        strengthScore: 8,
        functionScore: 7,
        anamnesis:
          'Nyeri ringan hanya setelah aktivitas lama. Sudah mencoba jogging 10 menit tanpa keluhan berarti.',
        physicalExamination:
          'ROM penuh mendekati sisi sehat. Kekuatan evertor 4+/5. Single-leg balance 30 detik dan 10 detik mata tertutup. Hop test 80% dibanding kiri.',
        diagnosis: 'Lateral ankle sprain grade II dalam fase akhir rehabilitasi.',
        treatment:
          'Plyometric ringan dua kaki, single-leg balance dengan mata tertutup, penguatan calf raise, edukasi progresi latihan futsal.',
        evaluation: 'Fungsi 85% dari sisi sehat, siap progresi ke latihan agility.',
        followUpPlan: 'Belum diizinkan sprint dan lompat penuh; evaluasi ulang sesi berikutnya.',
        summary: 'Sesi 3: nyeri VAS 2, stabilitas baik, lanjut latihan agility terkontrol.',
      },
    ],
    upcoming: {
      inDays: 2,
      startTime: '09:00',
      type: 'EVALUATION',
      note: 'Evaluasi kesiapan return-to-sport: hop test, agility, dan kekuatan peroneus.',
    },
    treatmentPlan: {
      goals:
        'Menghilangkan nyeri dan edema, memulihkan ROM penuh, meningkatkan kekuatan peroneus dan proprioception, mencegah re-cedera.',
      interventions:
        'Modalitas anti-edema, mobilisasi talocrural, penguatan evertor, balance training, plyometric bertahap, edukasi return-to-sport.',
      reviewIntervalText: 'Evaluasi tiap 2 minggu',
      precautions: 'Hentikan latihan bila bengkak kembali atau nyeri >3/10.',
      status: 'ACTIVE',
      activatedDaysAgo: 34,
    },
    homeProgram: {
      status: 'ACTIVE',
      items: [
        {
          name: 'Ankle Alphabet',
          instruction:
            'Duduk dengan kaki menggantung. Gambar huruf A-Z dengan ujung jari kaki secara perlahan pada setiap arah gerakan.',
          sets: 1,
          repetitions: 1,
          durationSeconds: 120,
          frequencyText: '2x sehari',
          precaution: 'Lakukan dalam rentang gerak yang nyaman, tanpa nyeri tajam.',
        },
        {
          name: 'Theraband Eversion',
          instruction:
            'Ikat theraband pada kaki yang sehat, lilitkan ke punggung kaki kanan. Putar telapak kaki ke arah luar melawan tahanan, tahan 2 detik.',
          sets: 3,
          repetitions: 15,
          durationSeconds: null,
          frequencyText: '1x sehari',
          precaution: 'Gunakan tahanan ringan, gerakan hanya dari pergelangan kaki.',
        },
        {
          name: 'Single-Leg Balance Progresif',
          instruction:
            'Berdiri satu kaki di lantai datar, tahan 30 detik. Bila nyaman, lanjutkan dengan mata tertutup atau alas tidak stabil.',
          sets: 3,
          repetitions: 1,
          durationSeconds: 30,
          frequencyText: '2x sehari',
          precaution: 'Lakukan dekat dinding atau pegangan untuk keamanan.',
        },
      ],
    },
    notifications: [
      {
        title: 'Form Awal Disetujui',
        message: 'Formulir awal Anda disetujui. Terapis menyusun program rehabilitasi pergelangan kaki.',
        actionUrl: '/dashboard/intake',
        isRead: true,
        daysAgo: 35,
      },
      {
        title: 'Evaluasi Return-to-Sport',
        message: 'Jadwal evaluasi kesiapan kembali berolahraga sudah ditambahkan ke agenda Anda.',
        actionUrl: '/dashboard/appointments',
        isRead: false,
        daysAgo: 1,
      },
    ],
  },
  {
    email: `patient4${DUMMY_DOMAIN}`,
    password: 'DummyP4!2026',
    fullName: 'Nurul Aini',
    phone: '0811-9900-0004',
    gender: 'FEMALE',
    dateOfBirth: '1993-07-17',
    occupation: 'Guru',
    addressLine: 'Jl. Anggrek No. 9, Gresik',
    addressProvince: 'JAWA TIMUR',
    addressCity: 'KABUPATEN GRESIK',
    emergencyContactName: 'Yusuf Aini',
    emergencyContactRelationship: 'Suami',
    emergencyContactPhone: '0811-9900-1004',
    medicalRecordNumber: 'MR-2026-1004',
    therapistEmail: THERAPISTS[1].email,
    caseStatus: 'ON_HOLD',
    therapyGoal:
      'Menurunkan frekuensi sakit kepala tegang, merilekskan otot leher-bahu, dan memperbaiki postur mengajar di depan layar.',
    therapyDiagnosisLabel: 'Tension-Type Headache e.c. Upper Cross Syndrome',
    therapyFrequencyText: '1x Seminggu',
    therapistNote:
      'Terapi dijeda sementara karena pasien tugas luar kota 3 minggu. Program latihan rumah tetap dilanjutkan dan dievaluasi saat pasien kembali.',
    therapistNoteDaysAgo: 12,
    nextTherapyInDays: null,
    intake: {
      status: 'ACCEPTED',
      chiefComplaint: 'Sakit kepala tegang dan nyeri tengkuk berulang, terutama sore hari setelah mengajar.',
      affectedArea: 'Kepala bagian belakang, tengkuk, dan bahu',
      onsetDescription: 'Berulang dalam 2 bulan terakhir, 3-4 kali per minggu.',
      triggeringEvent: 'Menatap layar komputer lama saat menyiapkan bahan ajar.',
      aggravatingFactors: 'Stres kerja, kurang peregangan, dan kurang tidur.',
      relievingFactors: 'Istirahat sejenak dan stretching leher.',
      dailyLimitations: 'Konsentrasi mengajar menurun saat kepala mulai nyeri.',
      previousInjuryHistory: 'Tidak ada cedera fisik berarti.',
      surgeryHistory: 'Tidak ada operasi.',
      relevantMedicalHistory: 'Asma ringan, tidak ada migrain terdiagnosis.',
      currentMedication: 'Tidak rutin minum obat.',
      allergies: 'Tidak ada alergi obat.',
      patientGoal: 'Frekuensi sakit kepala berkurang dan nyaman bekerja.',
      reviewMessage:
        'Intake disetujui. Tension-type headache dengan upper cross syndrome. Fokus relaksasi otot, mobilitas servikal, dan koreksi postur.',
      submittedDaysAgo: 41,
      reviewedDaysAgo: 40,
    },
    sessions: [
      {
        daysAgo: 40,
        startTime: '15:00',
        painScore: 5,
        rangeOfMotionScore: 5,
        strengthScore: 5,
        functionScore: 5,
        anamnesis:
          'Nyeri kepala tegang 5/10, tengkuk kaku. Sakit kepala muncul 3 kali minggu ini setelah mengajar.',
        physicalExamination:
          'Spasme m. trapezius bilateral dan suboccipital. ROM ekstensi servikal terbatas. Tes provokasi nyeri kepala dari servikal positif ringan. Postur forward head.',
        diagnosis: 'Tension-type headache e.c. myofascial cervical & upper cross syndrome.',
        treatment:
          'Hot pack servikal, soft tissue release suboccipital dan trapezius, mobilisasi servikal grade II, latihan relaksasi pernapasan, edukasi postur.',
        evaluation: 'Ketegangan otot menurun, nyeri kepala berkurang setelah terapi.',
        followUpPlan: 'Latihan postur tiap 2 jam, evaluasi frekuensi sakit kepala mingguan.',
        summary: 'Sesi 1: nyeri kepala 5→3, otot tengkuk lebih rileks.',
      },
      {
        daysAgo: 26,
        startTime: '15:30',
        painScore: 3,
        rangeOfMotionScore: 7,
        strengthScore: 6,
        functionScore: 7,
        anamnesis:
          'Sakit kepala turun menjadi 1-2 kali per minggu. Nyeri tengkuk berkurang, tetapi muncul lagi setelah menyiapkan ujian.',
        physicalExamination:
          'Spasme suboccipital minimal. ROM servikal membaik, ekstensi 50°. Kekuatan deep neck flexor 3+/5. Postur kepala lebih netral saat diingatkan.',
        diagnosis: 'Tension-type headache membaik, disfungsi postural residual.',
        treatment:
          'Mobilisasi servikal grade III, stretching pectoralis dan upper trapezius, penguatan deep neck flexor, edukasi jeda layar 20-20-20.',
        evaluation: 'Frekuensi sakit kepala menurun, ROM membaik.',
        followUpPlan: 'Lanjutkan latihan mandiri; jadwal berikutnya menyesuaikan tugas luar kota.',
        summary: 'Sesi 2: frekuensi sakit kepala 1-2x/minggu, nyeri VAS 3.',
      },
    ],
    upcoming: null,
    treatmentPlan: {
      goals:
        'Menurunkan frekuensi tension-type headache, merilekskan otot servikal, memperbaiki postur kerja.',
      interventions:
        'Soft tissue release, mobilisasi servikal, stretching, penguatan deep neck flexor, edukasi ergonomi dan jeda layar.',
      reviewIntervalText: 'Evaluasi saat pasien kembali dari tugas luar kota',
      precautions: 'Segera hentikan latihan dan konsultasi bila sakit kepala disertai mual hebat atau gangguan penglihatan.',
      status: 'ACTIVE',
      activatedDaysAgo: 39,
    },
    homeProgram: {
      status: 'ACTIVE',
      items: [
        {
          name: 'Relaksasi Suboccipital',
          instruction:
            'Berbaring telentang, letakkan bola tenis terbungkus handuk di bawah tengkuk. Gerakkan kepala perlahan ke kanan-kiri selama 60 detik.',
          sets: 1,
          repetitions: 1,
          durationSeconds: 60,
          frequencyText: '1x sehari saat sore',
          precaution: 'Tekanan ringan saja, jangan sampai menimbulkan nyeri kepala.',
        },
        {
          name: 'Pectoralis Doorway Stretch',
          instruction:
            'Berdiri di depan kusen pintu, letakkan kedua lengan di kusen, lalu condongkan badan ke depan hingga terasa regangan di dada. Tahan 20 detik.',
          sets: 3,
          repetitions: 2,
          durationSeconds: null,
          frequencyText: '2x sehari',
          precaution: 'Jangan menahan napas dan jangan memaksa hingga nyeri.',
        },
        {
          name: 'Deep Neck Flexor Exercise',
          instruction:
            'Berbaring telentang, tarik dagu sedikit ke belakang seperti mengangguk kecil. Tahan 5 detik sambil menjaga kepala tetap di matras.',
          sets: 3,
          repetitions: 10,
          durationSeconds: null,
          frequencyText: '1x sehari',
          precaution: 'Gerakan kecil saja, jangan mengangkat kepala.',
        },
      ],
    },
    notifications: [
      {
        title: 'Terapi Dijeda Sementara',
        message: 'Jadwal terapi Anda dijeda sementara. Program latihan rumah tetap dapat diakses.',
        actionUrl: '/dashboard/progress',
        isRead: false,
        daysAgo: 12,
      },
      {
        title: 'Program Latihan Mandiri Diperbarui',
        message: 'Terapis memperbarui panduan latihan rumah untuk mengurangi ketegangan leher.',
        actionUrl: '/dashboard/exercises',
        isRead: true,
        daysAgo: 26,
      },
    ],
  },
  {
    email: `patient5${DUMMY_DOMAIN}`,
    password: 'DummyP5!2026',
    fullName: 'Dimas Aditya',
    phone: '0811-9900-0005',
    gender: 'MALE',
    dateOfBirth: '1988-09-30',
    occupation: 'Wiraswasta',
    addressLine: 'Jl. Cemara Raya No. 15, Sidoarjo',
    addressProvince: 'JAWA TIMUR',
    addressCity: 'KABUPATEN SIDOARJO',
    emergencyContactName: 'Rina Aditya',
    emergencyContactRelationship: 'Istri',
    emergencyContactPhone: '0811-9900-1005',
    medicalRecordNumber: 'MR-2026-1005',
    therapistEmail: THERAPISTS[0].email,
    caseStatus: 'COMPLETED',
    therapyGoal:
      'Memulihkan kekuatan otot quadriceps dan hamstring pasca rekonstruksi ACL, menormalkan pola jalan, dan kembali beraktivitas penuh.',
    therapyDiagnosisLabel: 'Post ACL Reconstruction Knee Dextra (fase lanjutan rehabilitasi)',
    therapyFrequencyText: 'Selesai program',
    therapistNote:
      'Pasien menyelesaikan seluruh target fungsional. Kekuatan quadriceps 95% dibanding sisi sehat, hop test simetris, dan pola jalan normal. Program terapi ditutup, latihan pemeliharaan dilanjutkan mandiri.',
    therapistNoteDaysAgo: 26,
    nextTherapyInDays: null,
    intake: {
      status: 'ACCEPTED',
      chiefComplaint: 'Nyeri dan kelemahan lutut kanan setelah operasi rekonstruksi ACL 3 bulan lalu.',
      affectedArea: 'Lutut kanan',
      onsetDescription: 'Pasca operasi rekonstruksi ACL 12 minggu sebelum asesmen.',
      triggeringEvent: 'Cedera lutut saat bermain basket 5 bulan lalu.',
      aggravatingFactors: 'Naik tangga, jongkok, dan berjalan jauh.',
      relievingFactors: 'Istirahat dan kompres es setelah latihan.',
      dailyLimitations: 'Belum bisa berlari, sulit naik tangga, dan takut lutut bengkak.',
      previousInjuryHistory: 'Cedera ACL lutut kanan 5 bulan lalu.',
      surgeryHistory: 'Rekonstruksi ACL lutut kanan 3 bulan lalu.',
      relevantMedicalHistory: 'Tidak ada penyakit kronis.',
      currentMedication: 'Suplemen kalsium, tidak ada obat rutin lain.',
      allergies: 'Tidak ada alergi obat.',
      patientGoal: 'Bisa berjalan normal, naik tangga, dan kembali berolahraga ringan.',
      reviewMessage:
        'Intake disetujui. Rehabilitasi pasca rekonstruksi ACL fase lanjutan. Fokus penguatan quadriceps/hamstring, kontrol neuromuscular, dan pola jalan.',
      submittedDaysAgo: 91,
      reviewedDaysAgo: 90,
    },
    sessions: [
      {
        daysAgo: 90,
        startTime: '10:00',
        painScore: 5,
        rangeOfMotionScore: 4,
        strengthScore: 3,
        functionScore: 3,
        anamnesis:
          'Nyeri lutut kanan 5/10 saat naik tangga. Masih takut menapak penuh dan lutut terasa tidak stabil.',
        physicalExamination:
          'Edema ringan pada lutut kanan. ROM fleksi 100°, ekstensi tertinggal 5°. Quadriceps 3/5. Pola jalan antalgic.',
        diagnosis: 'Post ACL reconstruction fase lanjutan dengan kelemahan quadriceps.',
        treatment:
          'Modalitas dingin, mobilisasi patella, quadriceps setting, straight leg raise, latihan ROM, edukasi penggunaan tangga.',
        evaluation: 'ROM dan aktivasi quadriceps mulai membaik.',
        followUpPlan: 'Latihan harian di rumah, hindari lompatan dan gerakan memutar.',
        summary: 'Sesi 1: nyeri VAS 5, mulai program penguatan terkontrol.',
      },
      {
        daysAgo: 74,
        startTime: '10:30',
        painScore: 3,
        rangeOfMotionScore: 6,
        strengthScore: 4,
        functionScore: 5,
        anamnesis: 'Nyeri berkurang saat naik tangga. Sudah berani menapak penuh tanpa alat bantu.',
        physicalExamination:
          'Edema minimal. ROM fleksi 115°, ekstensi penuh. Quadriceps 4-/5. Pola jalan membaik, masih sedikit pincang saat lelah.',
        diagnosis: 'Post ACL reconstruction, progres penguatan baik.',
        treatment:
          'Closed kinetic chain exercise, mini squat, leg press ringan, step-up rendah, latihan keseimbangan dua kaki.',
        evaluation: 'Kekuatan dan toleransi aktivitas meningkat.',
        followUpPlan: 'Progresi latihan tertutup, evaluasi pola jalan berikutnya.',
        summary: 'Sesi 2: nyeri VAS 3, ROM fleksi 115°, pola jalan membaik.',
      },
      {
        daysAgo: 58,
        startTime: '10:00',
        painScore: 2,
        rangeOfMotionScore: 8,
        strengthScore: 6,
        functionScore: 7,
        anamnesis: 'Nyeri hanya setelah aktivitas berat. Naik tangga sudah lebih percaya diri.',
        physicalExamination:
          'ROM 0-130°. Quadriceps 4+/5. Single-leg squat dangkal terkontrol. Keseimbangan satu kaki 20 detik.',
        diagnosis: 'Post ACL reconstruction, fase penguatan dan kontrol neuromuscular.',
        treatment:
          'Penguatan hamstring, single-leg squat dangkal, balance board, latihan pola jalan di treadmill.',
        evaluation: 'Kontrol neuromuscular membaik, nyeri minimal.',
        followUpPlan: 'Tingkatkan latihan keseimbangan dan fungsi harian.',
        summary: 'Sesi 3: nyeri VAS 2, kekuatan quadriceps 4+/5.',
      },
      {
        daysAgo: 42,
        startTime: '10:30',
        painScore: 1,
        rangeOfMotionScore: 9,
        strengthScore: 8,
        functionScore: 8,
        anamnesis: 'Hampir tanpa nyeri. Sudah bisa berlari jogging 10 menit di permukaan datar.',
        physicalExamination:
          'ROM simetris. Quadriceps 5/5, hamstring 4+/5. Hop test 85% dibanding kiri. Pola jalan normal.',
        diagnosis: 'Post ACL reconstruction, pemulihan fungsional mendekati tuntas.',
        treatment:
          'Latihan agility ringan, plyometric dua kaki, penguatan progresif, edukasi return-to-sport.',
        evaluation: 'Fungsi 90% dari sisi sehat.',
        followUpPlan: 'Evaluasi akhir dan tes fungsional pada sesi berikutnya.',
        summary: 'Sesi 4: nyeri VAS 1, hop test 85%, siap evaluasi akhir.',
      },
      {
        daysAgo: 26,
        startTime: '10:00',
        painScore: 0,
        rangeOfMotionScore: 10,
        strengthScore: 9,
        functionScore: 9,
        anamnesis:
          'Tidak ada nyeri. Pasien sudah kembali beraktivitas sehari-hari dan olahraga ringan tanpa keluhan.',
        physicalExamination:
          'ROM penuh simetris. Kekuatan quadriceps 95% dibanding sisi sehat. Hop test simetris. Pola jalan normal. Tidak ada efusi sendi.',
        diagnosis: 'Post ACL reconstruction, target rehabilitasi tercapai.',
        treatment: 'Evaluasi akhir, edukasi latihan pemeliharaan, dan rencana pemantauan mandiri.',
        evaluation: 'Seluruh target fungsional tercapai.',
        followUpPlan: 'Lanjutkan latihan pemeliharaan mandiri, kontrol bila muncul nyeri atau bengkak.',
        summary: 'Sesi 5: program terapi selesai, pasien kembali beraktivitas penuh.',
      },
    ],
    upcoming: null,
    treatmentPlan: {
      goals:
        'Memulihkan ROM lutut penuh, kekuatan quadriceps/hamstring ≥90% sisi sehat, pola jalan normal, dan kesiapan aktivitas.',
      interventions:
        'Latihan penguatan progresif, kontrol neuromuscular, balance training, latihan pola jalan, edukasi return-to-activity.',
      reviewIntervalText: 'Evaluasi tiap 2 minggu',
      precautions: 'Hentikan aktivitas bila lutut bengkak atau nyeri meningkat.',
      status: 'COMPLETED',
      activatedDaysAgo: 89,
    },
    homeProgram: {
      status: 'COMPLETED',
      items: [
        {
          name: 'Quadriceps Setting',
          instruction:
            'Berbaring telentang dengan lutut lurus. Kencangkan otot depan paha dengan menekan bagian belakang lutut ke matras, tahan 5 detik.',
          sets: 3,
          repetitions: 15,
          durationSeconds: null,
          frequencyText: '2x sehari',
          precaution: 'Jangan menahan napas; hentikan bila nyeri meningkat.',
        },
        {
          name: 'Straight Leg Raise',
          instruction:
            'Berbaring telentang, kencangkan quadriceps lalu angkat tungkai lurus sekitar 30 cm. Tahan 3 detik, turunkan perlahan.',
          sets: 3,
          repetitions: 10,
          durationSeconds: null,
          frequencyText: '1x sehari',
          precaution: 'Jaga lutut tetap lurus selama gerakan.',
        },
        {
          name: 'Step-Up Rendah',
          instruction:
            'Berdiri di depan anak tangga rendah. Naik dengan kaki kanan, turun perlahan dengan kontrol. Ganti sisi bila dianjurkan.',
          sets: 3,
          repetitions: 10,
          durationSeconds: null,
          frequencyText: '1x sehari',
          precaution: 'Gunakan pegangan untuk keamanan pada awal latihan.',
        },
      ],
    },
    notifications: [
      {
        title: 'Program Terapi Selesai',
        message:
          'Selamat! Seluruh target rehabilitasi Anda tercapai. Terapis menyertakan ringkasan akhir dan panduan latihan pemeliharaan.',
        actionUrl: '/dashboard/progress',
        isRead: false,
        daysAgo: 26,
      },
      {
        title: 'Ringkasan Akhir Perawatan',
        message: 'Catatan penutupan program terapi sudah tersedia di halaman perkembangan Anda.',
        actionUrl: '/dashboard/progress',
        isRead: true,
        daysAgo: 26,
      },
    ],
  },
  {
    email: `patient6${DUMMY_DOMAIN}`,
    password: 'DummyP6!2026',
    fullName: 'Putri Handayani',
    phone: '0811-9900-0006',
    gender: 'FEMALE',
    dateOfBirth: '1995-01-15',
    occupation: 'Desainer Grafis',
    addressLine: 'Jl. Dahlia No. 7, Surabaya',
    addressProvince: 'JAWA TIMUR',
    addressCity: 'KOTA SURABAYA',
    emergencyContactName: 'Bambang Handayani',
    emergencyContactRelationship: 'Ayah',
    emergencyContactPhone: '0811-9900-1006',
    medicalRecordNumber: 'MR-2026-1006',
    therapistEmail: THERAPISTS[0].email,
    caseStatus: 'INTAKE',
    therapyGoal:
      'Mengurangi nyeri pergelangan tangan kanan saat menggambar digital dan mencegah kekambuhan De Quervain.',
    therapyDiagnosisLabel: 'De Quervain Tenosynovitis Dextra (suspek, menunggu asesmen)',
    therapyFrequencyText: 'Belum ditentukan',
    therapistNote:
      'Menunggu asesmen awal. Intake sudah masuk dan perlu verifikasi riwayat penggunaan mouse tablet yang intensif.',
    therapistNoteDaysAgo: 1,
    nextTherapyInDays: 2,
    intake: {
      status: 'SUBMITTED',
      chiefComplaint: 'Nyeri pangkal ibu jari dan pergelangan tangan kanan saat memegang pena digital.',
      affectedArea: 'Pergelangan tangan kanan, sisi radial (pangkal ibu jari)',
      onsetDescription: 'Muncul 3 minggu lalu dan makin sering dalam 1 minggu terakhir.',
      triggeringEvent: 'Menggambar digital 8 jam per hari menjelang deadline proyek.',
      aggravatingFactors: 'Gerakan menggenggam, memutar pergelangan tangan, dan memegang mouse.',
      relievingFactors: 'Mengistirahatkan tangan dan kompres hangat.',
      dailyLimitations: 'Kesulitan menggenggam objek dan menurunnya kecepatan kerja.',
      previousInjuryHistory: 'Tidak ada cedera tangan sebelumnya.',
      surgeryHistory: 'Tidak ada operasi.',
      relevantMedicalHistory: 'Tidak ada penyakit kronis.',
      currentMedication: 'Tidak ada obat rutin.',
      allergies: 'Tidak ada alergi obat.',
      patientGoal: 'Tangan kembali nyaman untuk bekerja dan menggambar tanpa nyeri.',
      reviewMessage: null,
      submittedDaysAgo: 1,
      reviewedDaysAgo: null,
    },
    sessions: [],
    upcoming: {
      inDays: 2,
      startTime: '11:00',
      type: 'INITIAL_ASSESSMENT',
      note: 'Asesmen awal De Quervain. Mohon membawa hasil pemeriksaan penunjang bila ada.',
    },
    treatmentPlan: null,
    homeProgram: null,
    notifications: [
      {
        title: 'Form Awal Diterima',
        message: 'Formulir awal Anda sudah kami terima dan sedang menunggu peninjauan fisioterapis.',
        actionUrl: '/dashboard/intake',
        isRead: false,
        daysAgo: 1,
      },
      {
        title: 'Jadwal Asesmen Awal',
        message: 'Asesmen awal Anda telah dijadwalkan. Mohon hadir 10 menit lebih awal.',
        actionUrl: '/dashboard/appointments',
        isRead: false,
        daysAgo: 1,
      },
    ],
  },
];

function atDayOffset(daysFromToday: number, hour = 9, minute = 0) {
  const date = new Date();
  date.setHours(hour, minute, 0, 0);
  date.setDate(date.getDate() + daysFromToday);
  return date;
}

function dateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function scheduledDateValue(date: Date) {
  return `${dateKey(date)} 00:00:00`;
}

async function ensureUser(email: string, name: string, password: string) {
  const db = getDb();
  const normalizedEmail = email.toLowerCase();
  const [existing] = await db.select({ id: users.id }).from(users).where(eq(users.email, normalizedEmail)).limit(1);

  if (existing) {
    await db.update(users).set({ name, updatedAt: new Date() }).where(eq(users.id, existing.id));
    return existing.id;
  }

  const res = await getAuth().api.signUpEmail({
    body: { name, email: normalizedEmail, password },
  });
  const userId = (res as { user?: { id: string } }).user?.id ?? (res as { id?: string }).id;

  if (!userId) throw new Error(`Gagal membuat akun ${normalizedEmail}.`);
  return userId;
}

async function ensureTherapist(therapist: (typeof THERAPISTS)[number]) {
  const db = getDb();
  const userId = await ensureUser(therapist.email, therapist.name, therapist.password);

  await db
    .insert(profiles)
    .values({
      userId,
      displayName: therapist.name,
      phone: therapist.phone,
      accountType: 'THERAPIST',
    })
    .onConflictDoUpdate({
      target: profiles.userId,
      set: {
        displayName: therapist.name,
        phone: therapist.phone,
        accountType: 'THERAPIST',
        updatedAt: new Date(),
      },
    });

  const existingSchedule = await db
    .select({ id: therapistSchedules.id })
    .from(therapistSchedules)
    .where(eq(therapistSchedules.therapistId, userId))
    .limit(1);

  if (existingSchedule.length === 0) {
    await db.insert(therapistSchedules).values(
      [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
        therapistId: userId,
        dayOfWeek,
        startTime: '09:00',
        endTime: '16:00',
        isActive: true,
      })),
    );
  }

  console.log(`OK   terapis ${therapist.email} (${therapist.name})`);
  return userId;
}

async function ensurePatient(patient: PatientSeed, therapistId: string) {
  const db = getDb();
  const userId = await ensureUser(patient.email, patient.fullName, patient.password);

  await db
    .insert(profiles)
    .values({
      userId,
      displayName: patient.fullName,
      phone: patient.phone,
      accountType: 'USER',
    })
    .onConflictDoUpdate({
      target: profiles.userId,
      set: {
        displayName: patient.fullName,
        phone: patient.phone,
        accountType: 'USER',
        updatedAt: new Date(),
      },
    });

  const patientValues = {
    userId,
    fullName: patient.fullName,
    gender: patient.gender,
    medicalRecordNumber: patient.medicalRecordNumber,
    dateOfBirth: new Date(patient.dateOfBirth),
    occupation: patient.occupation,
    addressLine: patient.addressLine,
    addressProvince: patient.addressProvince,
    addressCity: patient.addressCity,
    emergencyContactName: patient.emergencyContactName,
    emergencyContactRelationship: patient.emergencyContactRelationship,
    emergencyContactPhone: patient.emergencyContactPhone,
    caseStatus: patient.caseStatus,
    caseCompletedAt: patient.caseStatus === 'COMPLETED' ? atDayOffset(-26, 11) : null,
    caseCompletedBy: patient.caseStatus === 'COMPLETED' ? therapistId : null,
    caseCompletionSummary:
      patient.caseStatus === 'COMPLETED'
        ? 'Program rehabilitasi selesai. Seluruh target fungsional tercapai; pasien melanjutkan latihan pemeliharaan mandiri.'
        : null,
    therapyGoal: patient.therapyGoal,
    therapyDiagnosisLabel: patient.therapyDiagnosisLabel,
    therapyFrequencyText: patient.therapyFrequencyText,
    nextTherapyAt: patient.nextTherapyInDays === null ? null : atDayOffset(patient.nextTherapyInDays, 10),
    therapistNote: patient.therapistNote,
    therapistNoteAuthor: THERAPISTS.find((t) => t.email === patient.therapistEmail)?.name ?? null,
    therapistNoteAt: atDayOffset(-patient.therapistNoteDaysAgo, 10),
    updatedAt: new Date(),
  };

  const [existingPatient] = await db
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.userId, userId))
    .limit(1);

  let patientId: string;
  if (existingPatient) {
    await db.update(patients).set(patientValues).where(eq(patients.id, existingPatient.id));
    patientId = existingPatient.id;
  } else {
    const [inserted] = await db.insert(patients).values(patientValues).returning({ id: patients.id });
    patientId = inserted.id;
  }

  const [existingAssignment] = await db
    .select({ id: patientAssignments.id })
    .from(patientAssignments)
    .where(eq(patientAssignments.patientId, patientId))
    .limit(1);

  if (existingAssignment) {
    await db
      .update(patientAssignments)
      .set({ staffUserId: therapistId, assignmentType: 'PRIMARY_THERAPIST' })
      .where(eq(patientAssignments.id, existingAssignment.id));
  } else {
    await db.insert(patientAssignments).values({
      patientId,
      staffUserId: therapistId,
      assignmentType: 'PRIMARY_THERAPIST',
      createdBy: therapistId,
    });
  }

  return { patientId, userId };
}

async function upsertIntake(patient: PatientSeed, patientId: string, therapistId: string) {
  const db = getDb();
  const intake = patient.intake;
  const values = {
    chiefComplaint: intake.chiefComplaint,
    affectedArea: intake.affectedArea,
    onsetDescription: intake.onsetDescription,
    triggeringEvent: intake.triggeringEvent,
    aggravatingFactors: intake.aggravatingFactors,
    relievingFactors: intake.relievingFactors,
    dailyLimitations: intake.dailyLimitations,
    previousInjuryHistory: intake.previousInjuryHistory,
    surgeryHistory: intake.surgeryHistory,
    relevantMedicalHistory: intake.relevantMedicalHistory,
    currentMedication: intake.currentMedication,
    allergies: intake.allergies,
    patientGoal: intake.patientGoal,
    dataAccuracyAcknowledged: 1,
    privacyConsent: 1,
    privacyConsentAt: atDayOffset(-intake.submittedDaysAgo, 9),
    mediaConsent: 0,
    status: intake.status,
    reviewMessage: intake.reviewMessage,
    reviewedBy: intake.status === 'ACCEPTED' ? therapistId : null,
    reviewedAt: intake.reviewedDaysAgo === null ? null : atDayOffset(-intake.reviewedDaysAgo, 12),
    submittedAt: atDayOffset(-intake.submittedDaysAgo, 9),
    updatedAt: new Date(),
  };

  const [existing] = await db
    .select({ id: patientIntakes.id })
    .from(patientIntakes)
    .where(eq(patientIntakes.patientId, patientId))
    .limit(1);

  if (existing) {
    await db.update(patientIntakes).set(values).where(eq(patientIntakes.id, existing.id));
  } else {
    await db.insert(patientIntakes).values({ patientId, version: 1, ...values });
  }
}

async function upsertTreatmentPlan(patient: PatientSeed, patientId: string, therapistId: string) {
  if (!patient.treatmentPlan) return null;
  const db = getDb();
  const plan = patient.treatmentPlan;

  const [existing] = await db
    .select({ id: treatmentPlans.id })
    .from(treatmentPlans)
    .where(eq(treatmentPlans.patientId, patientId))
    .limit(1);

  const values = {
    patientId,
    createdBy: therapistId,
    goals: plan.goals,
    interventions: plan.interventions,
    reviewIntervalText: plan.reviewIntervalText,
    reviewAt: atDayOffset(14, 9),
    precautions: plan.precautions,
    status: plan.status,
    patientVisible: 1,
    activatedAt: atDayOffset(-plan.activatedDaysAgo, 9),
    updatedAt: new Date(),
  };

  if (existing) {
    await db.update(treatmentPlans).set(values).where(eq(treatmentPlans.id, existing.id));
    return existing.id;
  }

  const [inserted] = await db.insert(treatmentPlans).values(values).returning({ id: treatmentPlans.id });
  return inserted.id;
}

async function ensureAppointments(patient: PatientSeed, patientId: string, therapistId: string) {
  const db = getDb();

  const existing = await db
    .select({ id: appointments.id })
    .from(appointments)
    .where(eq(appointments.patientId, patientId));

  if (existing.length === 0) {
    const values: (typeof appointments.$inferInsert)[] = [];

    for (const session of patient.sessions) {
      const sessionDate = atDayOffset(-session.daysAgo);
      values.push({
        patientId,
        therapistId,
        createdBy: therapistId,
        scheduledDate: scheduledDateValue(sessionDate),
        startTime: session.startTime,
        durationMinutes: 60,
        type: 'THERAPY_SESSION',
        status: 'COMPLETED',
        administrativeNote: 'Sesi terapi terapi terpadu sesuai rencana intervensi.',
        completionNote: session.summary,
        completedAt: atDayOffset(-session.daysAgo, Number(session.startTime.slice(0, 2)), 0),
        completedBy: therapistId,
      });
    }

    if (patient.upcoming) {
      const futureDate = atDayOffset(patient.upcoming.inDays);
      values.push({
        patientId,
        therapistId,
        createdBy: therapistId,
        scheduledDate: scheduledDateValue(futureDate),
        startTime: patient.upcoming.startTime,
        durationMinutes: 60,
        type: patient.upcoming.type,
        status: 'SCHEDULED',
        administrativeNote: patient.upcoming.note,
      });
    }

    if (values.length > 0) await db.insert(appointments).values(values);
  }

  return db
    .select({ id: appointments.id, scheduledDate: appointments.scheduledDate, startTime: appointments.startTime, status: appointments.status })
    .from(appointments)
    .where(eq(appointments.patientId, patientId));
}

async function upsertProgressRecords(
  patient: PatientSeed,
  patientId: string,
  therapistId: string,
  appointmentRows: { id: string; scheduledDate: string; startTime: string; status: string }[],
) {
  if (patient.sessions.length === 0) return;
  const db = getDb();

  const existing = await db
    .select({ id: therapyProgressRecords.id })
    .from(therapyProgressRecords)
    .where(eq(therapyProgressRecords.patientId, patientId));

  const completedAppointments = appointmentRows
    .filter((row) => row.status === 'COMPLETED')
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || a.startTime.localeCompare(b.startTime));

  for (let index = 0; index < patient.sessions.length; index += 1) {
    const session = patient.sessions[index];
    const linkedAppointment = completedAppointments[index];

    const values = {
      patientId,
      therapistId,
      appointmentId: linkedAppointment?.id ?? null,
      recordedAt: atDayOffset(-session.daysAgo, Number(session.startTime.slice(0, 2)), 30),
      painScore: session.painScore,
      rangeOfMotionScore: session.rangeOfMotionScore,
      strengthScore: session.strengthScore,
      functionScore: session.functionScore,
      anamnesis: session.anamnesis,
      physicalExamination: session.physicalExamination,
      diagnosis: session.diagnosis,
      treatment: session.treatment,
      evaluation: session.evaluation,
      followUpPlan: session.followUpPlan,
      summary: session.summary,
      status: 'FINALIZED' as const,
      patientVisible: 1,
      finalizedAt: atDayOffset(-session.daysAgo, Number(session.startTime.slice(0, 2)), 0),
      finalizedBy: therapistId,
      updatedAt: new Date(),
    };

    const record = existing[index];
    if (record) {
      await db.update(therapyProgressRecords).set(values).where(eq(therapyProgressRecords.id, record.id));
    } else {
      await db.insert(therapyProgressRecords).values(values);
    }
  }
}

async function upsertHomeProgram(
  patient: PatientSeed,
  patientId: string,
  therapistId: string,
  treatmentPlanId: string | null,
) {
  if (!patient.homeProgram) return;
  const db = getDb();
  const program = patient.homeProgram;

  const [existingProgram] = await db
    .select({ id: homePrograms.id })
    .from(homePrograms)
    .where(eq(homePrograms.patientId, patientId))
    .limit(1);

  const programValues = {
    patientId,
    treatmentPlanId,
    status: program.status,
    startsAt: atDayOffset(-30, 9),
    endsAt: program.status === 'COMPLETED' ? atDayOffset(-26, 9) : atDayOffset(60, 9),
    patientVisible: 1,
    createdBy: therapistId,
    updatedAt: new Date(),
  };

  let programId: string;
  if (existingProgram) {
    await db.update(homePrograms).set(programValues).where(eq(homePrograms.id, existingProgram.id));
    programId = existingProgram.id;
  } else {
    const [inserted] = await db.insert(homePrograms).values(programValues).returning({ id: homePrograms.id });
    programId = inserted.id;
  }

  const existingItems = await db
    .select({ id: homeProgramItems.id, sortOrder: homeProgramItems.sortOrder })
    .from(homeProgramItems)
    .where(eq(homeProgramItems.homeProgramId, programId));

  for (let index = 0; index < program.items.length; index += 1) {
    const item = program.items[index];
    const values = {
      homeProgramId: programId,
      name: item.name,
      instruction: item.instruction,
      sets: item.sets,
      repetitions: item.repetitions,
      durationSeconds: item.durationSeconds,
      frequencyText: item.frequencyText,
      precaution: item.precaution,
      sortOrder: index + 1,
      status: 'ACTIVE' as const,
      updatedAt: new Date(),
    };

    const existingItem = existingItems.find((row) => row.sortOrder === index + 1);
    if (existingItem) {
      await db.update(homeProgramItems).set(values).where(eq(homeProgramItems.id, existingItem.id));
    } else {
      await db.insert(homeProgramItems).values(values);
    }
  }
}

async function upsertConsents(patient: PatientSeed, patientId: string) {
  if (patient.intake.status !== 'ACCEPTED') return;
  const db = getDb();
  const grantedDaysAgo = patient.intake.reviewedDaysAgo ?? patient.intake.submittedDaysAgo;

  for (const type of ['PRIVACY_DATA_PROCESSING', 'CLINICAL_SERVICE'] as const) {
    await db
      .insert(consents)
      .values({
        patientId,
        type,
        policyVersion: CONSENT_POLICY_VERSION,
        status: 'GRANTED',
        grantedAt: atDayOffset(-grantedDaysAgo, 12),
        source: 'INTAKE',
        capturedBy: null,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [consents.patientId, consents.type, consents.policyVersion],
        set: { status: 'GRANTED', updatedAt: new Date() },
      });
  }
}

async function ensureNotifications(patient: PatientSeed, userId: string) {
  const db = getDb();

  const rows = await db
    .select({ id: notifications.id, title: notifications.title })
    .from(notifications)
    .where(eq(notifications.userId, userId));

  for (const notification of patient.notifications) {
    if (rows.some((row) => row.title === notification.title)) continue;

    await db.insert(notifications).values({
      userId,
      title: notification.title,
      message: notification.message,
      actionUrl: notification.actionUrl,
      isRead: notification.isRead,
      createdAt: atDayOffset(-notification.daysAgo, 12),
    });
  }
}

async function run() {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to seed dummy clinic data in production.');
  }

  console.log('--- Seeding akun dummy terapis + pasien beserta isi klinisnya ---');

  const therapistIds = new Map<string, string>();
  for (const therapist of THERAPISTS) {
    therapistIds.set(therapist.email, await ensureTherapist(therapist));
  }

  for (const patient of PATIENTS) {
    const therapistId = therapistIds.get(patient.therapistEmail);
    if (!therapistId) throw new Error(`Terapis ${patient.therapistEmail} tidak ditemukan.`);

    const { patientId, userId } = await ensurePatient(patient, therapistId);
    await upsertIntake(patient, patientId, therapistId);
    const treatmentPlanId = await upsertTreatmentPlan(patient, patientId, therapistId);
    const appointmentsRows = await ensureAppointments(patient, patientId, therapistId);
    await upsertProgressRecords(patient, patientId, therapistId, appointmentsRows);
    await upsertHomeProgram(patient, patientId, therapistId, treatmentPlanId);
    await upsertConsents(patient, patientId);
    await ensureNotifications(patient, userId);

    console.log(`OK   pasien ${patient.email} (${patient.fullName}) - ${patient.caseStatus}`);
  }

  console.log('');
  console.log('Kredensial login dummy:');
  for (const therapist of THERAPISTS) {
    console.log(`  TERAPIS  ${therapist.email}  /  ${therapist.password}`);
  }
  for (const patient of PATIENTS) {
    console.log(`  PASIEN   ${patient.email}  /  ${patient.password}`);
  }
  console.log('');
  console.log('Bersihkan dengan: pnpm db:seed:dummy:removeAll');
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
