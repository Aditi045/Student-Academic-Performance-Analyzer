/**
 * Report Export Generators (PDF & Excel)
 * Phase 7.5 - Unified Reports & Analytics Module
 *
 * Generates real binary PDF (pdfkit) and XLSX (exceljs) exports directly from
 * verified, role-scoped SQL report payloads.
 */

const PDFDocument = require('pdfkit');
const ExcelJS = require('exceljs');

const REPORT_TITLES = {
  'overview': 'Executive Overview & Analytics Report',
  'academic-performance': 'Academic Performance & Marks Report',
  'attendance': 'Attendance & Eligibility Report',
  'enrollment': 'Enrollment & Academic Structure Report'
};

function formatDateValue(val) {
  if (!val) return null;
  if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
  const d = new Date(val);
  return isNaN(d.getTime()) ? null : d;
}

function formatDateStr(val) {
  const d = formatDateValue(val);
  if (!d) return '—';
  return d.toISOString().slice(0, 10);
}

function formatPct(val) {
  if (val === null || val === undefined || isNaN(Number(val))) return 'Not Evaluated';
  return `${Number(val).toFixed(2)}%`;
}

function formatNum(val, decimals = 2) {
  if (val === null || val === undefined || isNaN(Number(val))) return '—';
  return Number(val).toFixed(decimals);
}

function formatAppliedFilters(filters) {
  const parts = [];
  if (filters.academic_year_id) parts.push(`Academic Year ID: ${filters.academic_year_id}`);
  if (filters.semester_id) parts.push(`Semester ID: ${filters.semester_id}`);
  if (filters.subject_id) parts.push(`Subject ID: ${filters.subject_id}`);
  if (filters.semester_subject_id) parts.push(`Offering ID: ${filters.semester_subject_id}`);
  if (filters.assessment_id) parts.push(`Assessment ID: ${filters.assessment_id}`);
  if (filters.student_id) parts.push(`Student ID: ${filters.student_id}`);
  if (filters.evaluation_status) parts.push(`Evaluation: ${filters.evaluation_status}`);
  if (filters.attendance_status) parts.push(`Attendance Status: ${filters.attendance_status}`);
  if (filters.enrollment_status) parts.push(`Enrollment Status: ${filters.enrollment_status}`);
  if (filters.student_status) parts.push(`Student Status: ${filters.student_status}`);
  if (filters.date_from) parts.push(`From: ${filters.date_from}`);
  if (filters.date_to) parts.push(`To: ${filters.date_to}`);
  if (filters.threshold !== null && filters.threshold !== undefined) parts.push(`Threshold: ${filters.threshold}%`);
  if (filters.search) parts.push(`Search: "${filters.search}"`);
  return parts.length > 0 ? parts.join(' | ') : 'None (All Authorized Records)';
}

function getSummaryEntries(reportType, role, data) {
  if (reportType === 'overview') {
    const k = data.kpis || {};
    const att = k.attendance || {};
    const entries = [];
    if (role === 'Admin') {
      entries.push(['Total Students', String(k.total_students ?? 0)]);
      entries.push(['Active Students', String(k.active_students ?? 0)]);
      entries.push(['Enrolled Students (Filtered)', String(k.enrolled_students ?? 0)]);
      entries.push(['Course Offerings (Filtered)', String(k.course_offerings ?? 0)]);
    } else if (role === 'Teacher') {
      entries.push(['Assigned Offerings', String(k.assigned_offerings ?? 0)]);
      entries.push(['Enrolled Students', String(k.enrolled_students ?? 0)]);
    } else {
      entries.push(['Enrolled Semesters', String(k.enrolled_semesters ?? 0)]);
      entries.push(['Enrolled Subjects', String(k.enrolled_subjects ?? 0)]);
    }
    entries.push(['Evaluated Assessments', String(k.assessments_evaluated ?? 0)]);
    entries.push(['Pending Assessments', String(k.assessments_pending ?? 0)]);
    entries.push(['Overall Marks %', formatPct(k.overall_marks_percentage)]);
    entries.push(['Overall Attendance %', formatPct(att.attendance_percentage)]);
    entries.push(['Attendance Standing', att.eligibility_status || 'Not Evaluated']);
    return entries;
  }

  if (reportType === 'academic-performance') {
    const s = data.summary || {};
    return [
      ['Unique Assessments', String(s.unique_assessments ?? 0)],
      ['Graded Evaluations', String(s.assessments_evaluated ?? 0)],
      ['Pending Evaluations', String(s.assessments_pending ?? 0)],
      ['Evaluated Marks Obtained', `${formatNum(s.total_marks_obtained)} / ${formatNum(s.total_max_marks_evaluated)}`],
      ['Overall Marks %', formatPct(s.overall_percentage)],
      ['Highest Score %', formatPct(s.highest_percentage)],
      ['Lowest Score %', formatPct(s.lowest_percentage)]
    ];
  }

  if (reportType === 'attendance') {
    const s = data.summary || {};
    return [
      ['Unique Sessions', String(s.unique_sessions ?? 0)],
      ['Present / Late', `${s.present_count ?? 0} / ${s.late_count ?? 0}`],
      ['Absent / Excused', `${s.absent_count ?? 0} / ${s.excused_count ?? 0}`],
      ['Attended / Evaluated', `${s.attended_count ?? 0} / ${s.evaluated_count ?? 0}`],
      ['Overall Attendance %', formatPct(s.attendance_percentage)],
      ['Eligibility Standing', s.eligibility_status || 'Not Evaluated'],
      [`Below Threshold (<${data.threshold_percentage}%)`, String(s.low_attendance_count ?? 0)]
    ];
  }

  const s = data.summary || {};
  return [
    ['Master Students', String(s.total_students ?? 0)],
    ['Active Students', String(s.active_students ?? 0)],
    ['Total Enrollments', String(s.total_enrollments ?? 0)],
    ['Enrolled / Completed / Dropped', `${s.active_enrolled ?? 0} / ${s.completed_enrollments ?? 0} / ${s.dropped_enrollments ?? 0}`],
    ['Course Offerings', String(s.total_offerings ?? 0)],
    ['Assigned / Unassigned Offerings', `${s.assigned_offerings ?? 0} / ${s.unassigned_offerings ?? 0}`],
    ['Faculty Count', String(s.total_teachers ?? 0)]
  ];
}

// ============================================================================
// PDF GENERATOR (pdfkit)
// ============================================================================

function drawPdfTable(doc, title, columns, rows) {
  const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
  const startX = doc.page.margins.left;
  const bottomLimit = doc.page.height - doc.page.margins.bottom - 28;

  if (doc.y + 52 > bottomLimit) {
    doc.addPage();
  }

  doc.moveDown(0.5);
  doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text(title, startX, doc.y);
  doc.moveDown(0.25);

  if (!rows || rows.length === 0) {
    doc.font('Helvetica-Oblique').fontSize(9).fillColor('#64748b').text('No records available for the selected filters.', startX, doc.y);
    doc.moveDown(0.5);
    return;
  }

  const totalWeight = columns.reduce((acc, c) => acc + (c.weight || 1), 0);
  const colWidths = columns.map(c => ((c.weight || 1) / totalWeight) * pageWidth);

  const renderHeader = () => {
    const headerY = doc.y;
    const headerH = 20;
    doc.save();
    doc.rect(startX, headerY, pageWidth, headerH).fill('#0f172a');
    doc.font('Helvetica-Bold').fontSize(8).fillColor('#ffffff');
    let curX = startX;
    columns.forEach((col, i) => {
      doc.text(col.label, curX + 4, headerY + 6, {
        width: colWidths[i] - 8,
        align: col.align || 'left',
        lineBreak: false,
        ellipsis: true
      });
      curX += colWidths[i];
    });
    doc.restore();
    doc.y = headerY + headerH;
  };

  renderHeader();

  rows.forEach((row, rIdx) => {
    const rowH = 18;
    if (doc.y + rowH > bottomLimit) {
      doc.addPage();
      renderHeader();
    }
    const rowY = doc.y;
    doc.save();
    if (rIdx % 2 === 1) {
      doc.rect(startX, rowY, pageWidth, rowH).fill('#f8fafc');
    }
    doc.moveTo(startX, rowY + rowH).lineTo(startX + pageWidth, rowY + rowH).strokeColor('#e2e8f0').lineWidth(0.5).stroke();
    doc.font('Helvetica').fontSize(8).fillColor('#1e293b');
    let curX = startX;
    columns.forEach((col, i) => {
      const val = row[col.key] !== undefined && row[col.key] !== null ? String(row[col.key]) : '—';
      doc.text(val, curX + 4, rowY + 5, {
        width: colWidths[i] - 8,
        align: col.align || 'left',
        lineBreak: false,
        ellipsis: true
      });
      curX += colWidths[i];
    });
    doc.restore();
    doc.y = rowY + rowH;
  });

  doc.moveDown(0.5);
}

async function buildReportPdfBuffer({ reportType, role, user, filters, data }) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        layout: 'landscape',
        margin: 36,
        bufferPages: true,
        info: {
          Title: `Student Performance Analyzer - ${REPORT_TITLES[reportType] || 'Report'}`,
          Author: 'Student Academic Performance Analyzer'
        }
      });

      const chunks = [];
      doc.on('data', chunk => chunks.push(chunk));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', err => reject(err));

      const pageWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
      const startX = doc.page.margins.left;
      const generatedAt = new Date();
      const rolePrefix = role === 'Admin' ? 'Institutional' : (role === 'Teacher' ? 'Faculty Teaching' : 'Personal Student');
      const fullTitle = `${rolePrefix} ${REPORT_TITLES[reportType] || 'Report'}`;

      // Header Banner
      doc.save();
      doc.rect(startX, doc.y, pageWidth, 54).fill('#0f172a');
      doc.font('Helvetica-Bold').fontSize(15).fillColor('#ffffff')
        .text('Student Academic Performance Analyzer', startX + 14, doc.y + 10);
      doc.font('Helvetica').fontSize(10).fillColor('#93c5fd')
        .text(fullTitle, startX + 14, doc.y + 2);
      doc.restore();
      doc.y += 62;

      // Metadata & Active Filters Box
      const metaY = doc.y;
      const filterStr = formatAppliedFilters(filters);
      doc.save();
      doc.rect(startX, metaY, pageWidth, 42).fill('#f1f5f9');
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#334155')
        .text(`Generated: ${generatedAt.toISOString().replace('T', ' ').slice(0, 19)} UTC`, startX + 10, metaY + 7);
      doc.text(`Role Scope: ${role} (${user.email})`, startX + 270, metaY + 7);
      doc.font('Helvetica').fontSize(8).fillColor('#475569')
        .text(`Applied Filters: ${filterStr}`, startX + 10, metaY + 22, { width: pageWidth - 20, ellipsis: true, lineBreak: false });
      doc.restore();
      doc.y = metaY + 50;

      // Summary KPI Grid
      const summaryEntries = getSummaryEntries(reportType, role, data);
      const cardGap = 8;
      const colsPerRow = Math.min(4, summaryEntries.length || 1);
      const cardW = (pageWidth - cardGap * (colsPerRow - 1)) / colsPerRow;
      for (let i = 0; i < summaryEntries.length; i += colsPerRow) {
        const rowCards = summaryEntries.slice(i, i + colsPerRow);
        const cardY = doc.y;
        rowCards.forEach(([label, val], idx) => {
          const cx = startX + idx * (cardW + cardGap);
          doc.save();
          doc.roundedRect(cx, cardY, cardW, 38, 4).fillAndStroke('#ffffff', '#cbd5e1');
          doc.font('Helvetica-Bold').fontSize(7.5).fillColor('#64748b').text(label.toUpperCase(), cx + 8, cardY + 6, { width: cardW - 16, lineBreak: false, ellipsis: true });
          doc.font('Helvetica-Bold').fontSize(11).fillColor('#0f172a').text(val, cx + 8, cardY + 19, { width: cardW - 16, lineBreak: false, ellipsis: true });
          doc.restore();
        });
        doc.y = cardY + 46;
      }

      // Calculation / Policy Note
      const noteParts = [];
      if (data.calculation_note) noteParts.push(data.calculation_note);
      if (data.calculation_notes?.marks) noteParts.push(data.calculation_notes.marks);
      if (data.calculation_notes?.attendance) noteParts.push(data.calculation_notes.attendance);
      if (data.threshold_note) noteParts.push(data.threshold_note);
      if (data.export_meta?.truncated) {
        noteParts.push(`Export Row Limit Notice: Detailed records capped at ${data.export_meta.row_limit} of ${data.export_meta.total_rows} matching rows. Narrow filters for a complete subset.`);
      }
      if (noteParts.length > 0) {
        doc.font('Helvetica-Oblique').fontSize(7.5).fillColor('#475569').text(noteParts.join(' '), startX, doc.y, { width: pageWidth });
        doc.moveDown(0.4);
      }

      // Report-specific tables
      if (reportType === 'overview') {
        drawPdfTable(doc, 'Semester-Wise Comparison', [
          { key: 'year_name', label: 'Academic Year', weight: 1.1 },
          { key: 'term_name', label: 'Semester', weight: 1.4 },
          { key: 'enrolled_students', label: 'Students', weight: 0.7, align: 'right' },
          { key: 'assessments_evaluated', label: 'Graded', weight: 0.7, align: 'right' },
          { key: 'assessments_pending', label: 'Pending', weight: 0.7, align: 'right' },
          { key: 'marks_pct_fmt', label: 'Marks Avg %', weight: 1.0, align: 'right' },
          { key: 'att_pct_fmt', label: 'Attendance %', weight: 1.0, align: 'right' },
          { key: 'attendance_status', label: 'Standing', weight: 1.1 }
        ], (data.semester_comparison || []).map(r => ({
          ...r,
          marks_pct_fmt: formatPct(r.marks_percentage),
          att_pct_fmt: formatPct(r.attendance_percentage)
        })));

        drawPdfTable(doc, 'Subject-Wise Comparison', [
          { key: 'subject_code', label: 'Code', weight: 0.9 },
          { key: 'subject_name', label: 'Subject Name', weight: 1.8 },
          { key: 'term_name', label: 'Semester', weight: 1.2 },
          { key: 'instructor_name', label: 'Instructor', weight: 1.3 },
          { key: 'marks_pct_fmt', label: 'Marks Avg %', weight: 0.9, align: 'right' },
          { key: 'att_pct_fmt', label: 'Attendance %', weight: 0.9, align: 'right' },
          { key: 'attendance_status', label: 'Standing', weight: 1.0 }
        ], (data.subject_comparison || []).map(r => ({
          ...r,
          marks_pct_fmt: formatPct(r.marks_percentage),
          att_pct_fmt: formatPct(r.attendance_percentage)
        })));
      } else if (reportType === 'academic-performance') {
        drawPdfTable(doc, 'Subject-Wise Marks Summary', [
          { key: 'subject_code', label: 'Code', weight: 0.9 },
          { key: 'subject_name', label: 'Subject Name', weight: 1.7 },
          { key: 'term_name', label: 'Semester', weight: 1.1 },
          { key: 'assessments_evaluated', label: 'Graded', weight: 0.7, align: 'right' },
          { key: 'assessments_pending', label: 'Pending', weight: 0.7, align: 'right' },
          { key: 'score_fmt', label: 'Obtained / Max', weight: 1.2, align: 'right' },
          { key: 'avg_pct_fmt', label: 'Average %', weight: 0.9, align: 'right' },
          { key: 'high_pct_fmt', label: 'High %', weight: 0.8, align: 'right' },
          { key: 'low_pct_fmt', label: 'Low %', weight: 0.8, align: 'right' }
        ], (data.subject_summary || []).map(r => ({
          ...r,
          score_fmt: `${formatNum(r.total_marks_obtained)} / ${formatNum(r.total_max_marks_evaluated)}`,
          avg_pct_fmt: formatPct(r.average_percentage),
          high_pct_fmt: formatPct(r.highest_percentage),
          low_pct_fmt: formatPct(r.lowest_percentage)
        })));

        drawPdfTable(doc, 'Assessment-Wise Analysis', [
          { key: 'subject_code', label: 'Subject', weight: 0.9 },
          { key: 'assessment_name', label: 'Assessment', weight: 1.5 },
          { key: 'assessment_type', label: 'Type', weight: 0.8 },
          { key: 'date_fmt', label: 'Date', weight: 0.9 },
          { key: 'max_marks_fmt', label: 'Max', weight: 0.6, align: 'right' },
          { key: 'weight_fmt', label: 'Wt %', weight: 0.6, align: 'right' },
          { key: 'graded_pending', label: 'Graded / Pend', weight: 0.9, align: 'right' },
          { key: 'avg_score_fmt', label: 'Avg Score', weight: 0.8, align: 'right' },
          { key: 'avg_pct_fmt', label: 'Avg %', weight: 0.8, align: 'right' }
        ], (data.assessment_summary || []).map(a => ({
          ...a,
          date_fmt: formatDateStr(a.assessment_date),
          max_marks_fmt: formatNum(a.max_marks),
          weight_fmt: `${formatNum(a.weightage_percentage, 0)}%`,
          graded_pending: `${a.graded_count} / ${a.pending_count}`,
          avg_score_fmt: a.average_score !== null ? formatNum(a.average_score) : '—',
          avg_pct_fmt: formatPct(a.average_percentage)
        })));

        drawPdfTable(doc, 'Detailed Assessment Marks', [
          { key: 'roll_number', label: 'Roll No', weight: 0.9 },
          { key: 'student_name', label: 'Student', weight: 1.4 },
          { key: 'subject_code', label: 'Subject', weight: 0.8 },
          { key: 'assessment_name', label: 'Assessment', weight: 1.4 },
          { key: 'marks_fmt', label: 'Obtained', weight: 0.7, align: 'right' },
          { key: 'max_fmt', label: 'Max', weight: 0.6, align: 'right' },
          { key: 'pct_fmt', label: '%', weight: 0.8, align: 'right' },
          { key: 'evaluation_status', label: 'Status', weight: 0.8 },
          { key: 'grade', label: 'Grade', weight: 0.6 }
        ], (data.detailed_records || []).map(r => ({
          ...r,
          marks_fmt: r.evaluation_status === 'Graded' ? formatNum(r.marks_obtained) : 'Not Graded',
          max_fmt: formatNum(r.max_marks),
          pct_fmt: r.evaluation_status === 'Graded' ? formatPct(r.percentage) : '—'
        })));
      } else if (reportType === 'attendance') {
        drawPdfTable(doc, 'Subject-Wise Attendance Summary', [
          { key: 'subject_code', label: 'Code', weight: 0.9 },
          { key: 'subject_name', label: 'Subject Name', weight: 1.7 },
          { key: 'term_name', label: 'Semester', weight: 1.1 },
          { key: 'present_count', label: 'Present', weight: 0.6, align: 'right' },
          { key: 'late_count', label: 'Late', weight: 0.5, align: 'right' },
          { key: 'absent_count', label: 'Absent', weight: 0.6, align: 'right' },
          { key: 'excused_count', label: 'Excused', weight: 0.6, align: 'right' },
          { key: 'evaluated_count', label: 'Evaluated', weight: 0.7, align: 'right' },
          { key: 'att_pct_fmt', label: 'Att %', weight: 0.9, align: 'right' },
          { key: 'eligibility_status', label: 'Eligibility', weight: 1.0 }
        ], (data.subject_summary || []).map(r => ({
          ...r,
          att_pct_fmt: formatPct(r.attendance_percentage)
        })));

        drawPdfTable(doc, `Students Below Configurable Threshold (<${data.threshold_percentage}%)`, [
          { key: 'roll_number', label: 'Roll No', weight: 0.9 },
          { key: 'student_name', label: 'Student Name', weight: 1.5 },
          { key: 'subject_code', label: 'Subject', weight: 0.9 },
          { key: 'term_name', label: 'Semester', weight: 1.1 },
          { key: 'attended_eval', label: 'Attended / Eval', weight: 1.0, align: 'right' },
          { key: 'excused_count', label: 'Excused', weight: 0.6, align: 'right' },
          { key: 'att_pct_fmt', label: 'Attendance %', weight: 0.9, align: 'right' }
        ], (data.low_attendance_students || []).map(r => ({
          ...r,
          attended_eval: `${r.attended_count} / ${r.evaluated_count}`,
          att_pct_fmt: formatPct(r.attendance_percentage)
        })));

        drawPdfTable(doc, 'Session-Wise Attendance History', [
          { key: 'date_fmt', label: 'Date', weight: 0.9 },
          { key: 'subject_code', label: 'Subject', weight: 0.9 },
          { key: 'session_type', label: 'Type', weight: 0.7 },
          { key: 'roll_number', label: 'Roll No', weight: 0.9 },
          { key: 'student_name', label: 'Student', weight: 1.3 },
          { key: 'status', label: 'Status', weight: 0.8 },
          { key: 'topic_covered', label: 'Topic', weight: 1.5 }
        ], (data.session_history || []).map(r => ({
          ...r,
          date_fmt: formatDateStr(r.session_date)
        })));
      } else if (reportType === 'enrollment') {
        drawPdfTable(doc, 'Semester Enrollment Summary', [
          { key: 'year_name', label: 'Academic Year', weight: 1.1 },
          { key: 'term_name', label: 'Semester', weight: 1.4 },
          { key: 'students_enrolled', label: 'Students', weight: 0.8, align: 'right' },
          { key: 'active_enrolled', label: 'Enrolled', weight: 0.8, align: 'right' },
          { key: 'completed_count', label: 'Completed', weight: 0.8, align: 'right' },
          { key: 'dropped_count', label: 'Dropped', weight: 0.8, align: 'right' },
          { key: 'offerings_count', label: 'Offerings', weight: 0.8, align: 'right' }
        ], data.semester_enrollments || []);

        drawPdfTable(doc, 'Course Offering & Faculty Assignments', [
          { key: 'subject_code', label: 'Code', weight: 0.9 },
          { key: 'subject_name', label: 'Subject Name', weight: 1.6 },
          { key: 'term_name', label: 'Semester', weight: 1.2 },
          { key: 'instructor_name', label: 'Assigned Teacher', weight: 1.4 },
          { key: 'credits', label: 'Credits', weight: 0.6, align: 'right' },
          { key: 'enrolled_students_count', label: 'Enrolled', weight: 0.8, align: 'right' },
          { key: 'assessments_count', label: 'Assess.', weight: 0.7, align: 'right' },
          { key: 'sessions_count', label: 'Sessions', weight: 0.7, align: 'right' }
        ], data.offering_enrollments || []);

        drawPdfTable(doc, 'Detailed Student Semester Enrollments', [
          { key: 'roll_number', label: 'Roll No', weight: 0.9 },
          { key: 'student_name', label: 'Student Name', weight: 1.5 },
          { key: 'student_status', label: 'Student Status', weight: 1.0 },
          { key: 'term_name', label: 'Semester', weight: 1.2 },
          { key: 'year_name', label: 'Academic Year', weight: 1.0 },
          { key: 'date_fmt', label: 'Enrolled Date', weight: 0.9 },
          { key: 'enrollment_status', label: 'Enrollment Status', weight: 1.0 }
        ], (data.detailed_enrollments || []).map(r => ({
          ...r,
          date_fmt: formatDateStr(r.enrollment_date)
        })));
      }

      // Page Numbers Footer across all buffered pages
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc.save();
        doc.font('Helvetica').fontSize(8).fillColor('#64748b');
        doc.text(
          `Student Academic Performance Analyzer • ${fullTitle}`,
          startX,
          doc.page.height - 26,
          { width: pageWidth * 0.7, lineBreak: false }
        );
        doc.text(
          `Page ${i + 1} of ${range.count}`,
          startX,
          doc.page.height - 26,
          { width: pageWidth, align: 'right', lineBreak: false }
        );
        doc.restore();
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

// ============================================================================
// EXCEL GENERATOR (exceljs)
// ============================================================================

function addStyledSheet(workbook, sheetName, columns, rows) {
  const safeName = sheetName.slice(0, 31);
  const ws = workbook.addWorksheet(safeName, {
    views: [{ state: 'frozen', ySplit: 1 }]
  });

  ws.columns = columns.map(c => ({
    header: c.header,
    key: c.key,
    width: c.width || 18,
    style: c.numFmt ? { numFmt: c.numFmt } : undefined
  }));

  const headerRow = ws.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF0F172A' }
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'left' };
  headerRow.height = 24;

  (rows || []).forEach(r => {
    const added = ws.addRow(r);
    columns.forEach((col, idx) => {
      if (col.numFmt) {
        added.getCell(idx + 1).numFmt = col.numFmt;
      }
    });
  });

  // Auto-adjust widths cleanly within bounds
  ws.columns.forEach(col => {
    let maxLen = col.header ? col.header.length : 10;
    col.eachCell({ includeEmpty: false }, cell => {
      const val = cell.value instanceof Date
        ? '2026-12-31'
        : (cell.value !== null && cell.value !== undefined ? String(cell.value) : '');
      if (val.length > maxLen) maxLen = val.length;
    });
    col.width = Math.min(44, Math.max(12, maxLen + 4));
  });

  return ws;
}

async function buildReportExcelBuffer({ reportType, role, user, filters, data }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Student Academic Performance Analyzer';
  wb.created = new Date();

  const rolePrefix = role === 'Admin' ? 'Institutional' : (role === 'Teacher' ? 'Faculty Teaching' : 'Personal Student');
  const fullTitle = `${rolePrefix} ${REPORT_TITLES[reportType] || 'Report'}`;

  // 1. Summary Sheet
  const summaryWs = wb.addWorksheet('Summary');
  summaryWs.columns = [
    { header: 'Metric / Property', key: 'label', width: 34 },
    { header: 'Value', key: 'value', width: 56 }
  ];
  const sumHdr = summaryWs.getRow(1);
  sumHdr.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
  sumHdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  sumHdr.height = 24;

  const generatedRow = summaryWs.addRow({ label: 'Report Title', value: fullTitle });
  generatedRow.getCell(2).font = { bold: true };
  const dateRow = summaryWs.addRow({ label: 'Generated Date', value: new Date() });
  dateRow.getCell(2).numFmt = 'yyyy-mm-dd hh:mm:ss';
  summaryWs.addRow({ label: 'Role Scope', value: `${role} (${user.email})` });
  summaryWs.addRow({ label: 'Applied Filters', value: formatAppliedFilters(filters) });
  summaryWs.addRow({ label: '', value: '' });

  getSummaryEntries(reportType, role, data).forEach(([label, val]) => {
    const numVal = typeof val === 'string' && /^-?\d+(\.\d+)?$/.test(val) ? Number(val) : val;
    summaryWs.addRow({ label, value: numVal });
  });

  summaryWs.addRow({ label: '', value: '' });
  if (data.calculation_note) {
    summaryWs.addRow({ label: 'Calculation Rule', value: data.calculation_note });
  }
  if (data.calculation_notes?.marks) {
    summaryWs.addRow({ label: 'Marks Formula', value: data.calculation_notes.marks });
  }
  if (data.calculation_notes?.attendance) {
    summaryWs.addRow({ label: 'Attendance Formula', value: data.calculation_notes.attendance });
  }
  if (data.threshold_note) {
    summaryWs.addRow({ label: 'Threshold Note', value: data.threshold_note });
  }
  if (data.export_meta?.truncated) {
    const truncRow = summaryWs.addRow({
      label: 'Export Truncation Notice',
      value: `Detailed rows capped at ${data.export_meta.row_limit} of ${data.export_meta.total_rows} matching records. Apply narrower filters to export the full dataset.`
    });
    truncRow.getCell(2).font = { bold: true, color: { argb: 'FFB45309' } };
  }

  // 2. Category Data Sheets
  if (reportType === 'overview') {
    addStyledSheet(wb, 'Semester Comparison', [
      { header: 'Academic Year', key: 'year_name', width: 18 },
      { header: 'Semester', key: 'term_name', width: 24 },
      { header: 'Enrolled Students', key: 'enrolled_students', width: 16, numFmt: '0' },
      { header: 'Graded Assessments', key: 'assessments_evaluated', width: 18, numFmt: '0' },
      { header: 'Pending Assessments', key: 'assessments_pending', width: 18, numFmt: '0' },
      { header: 'Marks Avg (%)', key: 'marks_percentage', width: 16, numFmt: '0.00' },
      { header: 'Attendance (%)', key: 'attendance_percentage', width: 16, numFmt: '0.00' },
      { header: 'Evaluated Sessions', key: 'evaluated_sessions', width: 18, numFmt: '0' },
      { header: 'Attendance Standing', key: 'attendance_status', width: 20 }
    ], data.semester_comparison || []);

    addStyledSheet(wb, 'Subject Comparison', [
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Subject Name', key: 'subject_name', width: 28 },
      { header: 'Semester', key: 'term_name', width: 20 },
      { header: 'Academic Year', key: 'year_name', width: 16 },
      { header: 'Credits', key: 'credits', width: 10, numFmt: '0.0' },
      { header: 'Instructor', key: 'instructor_name', width: 22 },
      { header: 'Marks Avg (%)', key: 'marks_percentage', width: 14, numFmt: '0.00' },
      { header: 'Attendance (%)', key: 'attendance_percentage', width: 14, numFmt: '0.00' },
      { header: 'Attendance Standing', key: 'attendance_status', width: 20 }
    ], data.subject_comparison || []);
  } else if (reportType === 'academic-performance') {
    addStyledSheet(wb, 'Subject Marks Summary', [
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Subject Name', key: 'subject_name', width: 28 },
      { header: 'Semester', key: 'term_name', width: 20 },
      { header: 'Academic Year', key: 'year_name', width: 16 },
      { header: 'Graded', key: 'assessments_evaluated', width: 12, numFmt: '0' },
      { header: 'Pending', key: 'assessments_pending', width: 12, numFmt: '0' },
      { header: 'Marks Obtained', key: 'total_marks_obtained', width: 16, numFmt: '0.00' },
      { header: 'Evaluated Max Marks', key: 'total_max_marks_evaluated', width: 18, numFmt: '0.00' },
      { header: 'Average (%)', key: 'average_percentage', width: 14, numFmt: '0.00' },
      { header: 'Highest (%)', key: 'highest_percentage', width: 14, numFmt: '0.00' },
      { header: 'Lowest (%)', key: 'lowest_percentage', width: 14, numFmt: '0.00' }
    ], data.subject_summary || []);

    addStyledSheet(wb, 'Assessment Analysis', [
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Assessment Name', key: 'assessment_name', width: 26 },
      { header: 'Type', key: 'assessment_type', width: 14 },
      { header: 'Assessment Date', key: 'assessment_date_dt', width: 16, numFmt: 'yyyy-mm-dd' },
      { header: 'Max Marks', key: 'max_marks', width: 12, numFmt: '0.00' },
      { header: 'Weightage (%)', key: 'weightage_percentage', width: 14, numFmt: '0.00' },
      { header: 'Graded Count', key: 'graded_count', width: 14, numFmt: '0' },
      { header: 'Pending Count', key: 'pending_count', width: 14, numFmt: '0' },
      { header: 'Average Score', key: 'average_score', width: 14, numFmt: '0.00' },
      { header: 'Highest Score', key: 'highest_score', width: 14, numFmt: '0.00' },
      { header: 'Lowest Score', key: 'lowest_score', width: 14, numFmt: '0.00' },
      { header: 'Average (%)', key: 'average_percentage', width: 14, numFmt: '0.00' }
    ], (data.assessment_summary || []).map(a => ({
      ...a,
      assessment_date_dt: formatDateValue(a.assessment_date)
    })));

    if ((data.student_summary || []).length > 0) {
      addStyledSheet(wb, 'Student Marks Summary', [
        { header: 'Roll Number', key: 'roll_number', width: 16 },
        { header: 'First Name', key: 'first_name', width: 16 },
        { header: 'Last Name', key: 'last_name', width: 16 },
        { header: 'Status', key: 'student_status', width: 14 },
        { header: 'Graded', key: 'assessments_evaluated', width: 12, numFmt: '0' },
        { header: 'Pending', key: 'assessments_pending', width: 12, numFmt: '0' },
        { header: 'Marks Obtained', key: 'total_marks_obtained', width: 16, numFmt: '0.00' },
        { header: 'Evaluated Max', key: 'total_max_marks_evaluated', width: 16, numFmt: '0.00' },
        { header: 'Overall (%)', key: 'percentage', width: 14, numFmt: '0.00' }
      ], data.student_summary);
    }

    addStyledSheet(wb, 'Detailed Marks', [
      { header: 'Roll Number', key: 'roll_number', width: 16 },
      { header: 'Student Name', key: 'student_name', width: 24 },
      { header: 'Academic Year', key: 'year_name', width: 16 },
      { header: 'Semester', key: 'term_name', width: 20 },
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Subject Name', key: 'subject_name', width: 26 },
      { header: 'Assessment', key: 'assessment_name', width: 24 },
      { header: 'Type', key: 'assessment_type', width: 14 },
      { header: 'Assessment Date', key: 'assessment_date_dt', width: 16, numFmt: 'yyyy-mm-dd' },
      { header: 'Marks Obtained', key: 'marks_obtained', width: 15, numFmt: '0.00' },
      { header: 'Max Marks', key: 'max_marks', width: 12, numFmt: '0.00' },
      { header: 'Percentage (%)', key: 'percentage', width: 14, numFmt: '0.00' },
      { header: 'Status', key: 'evaluation_status', width: 14 },
      { header: 'Grade', key: 'grade', width: 10 },
      { header: 'Remarks', key: 'remarks', width: 24 }
    ], (data.detailed_records || []).map(r => ({
      ...r,
      assessment_date_dt: formatDateValue(r.assessment_date)
    })));
  } else if (reportType === 'attendance') {
    addStyledSheet(wb, 'Subject Attendance', [
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Subject Name', key: 'subject_name', width: 28 },
      { header: 'Semester', key: 'term_name', width: 20 },
      { header: 'Present', key: 'present_count', width: 10, numFmt: '0' },
      { header: 'Late', key: 'late_count', width: 10, numFmt: '0' },
      { header: 'Absent', key: 'absent_count', width: 10, numFmt: '0' },
      { header: 'Excused', key: 'excused_count', width: 10, numFmt: '0' },
      { header: 'Attended', key: 'attended_count', width: 12, numFmt: '0' },
      { header: 'Evaluated', key: 'evaluated_count', width: 12, numFmt: '0' },
      { header: 'Attendance (%)', key: 'attendance_percentage', width: 16, numFmt: '0.00' },
      { header: 'Eligibility', key: 'eligibility_status', width: 18 }
    ], data.subject_summary || []);

    addStyledSheet(wb, 'Low Attendance List', [
      { header: 'Roll Number', key: 'roll_number', width: 16 },
      { header: 'Student Name', key: 'student_name', width: 24 },
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Subject Name', key: 'subject_name', width: 26 },
      { header: 'Semester', key: 'term_name', width: 20 },
      { header: 'Attended', key: 'attended_count', width: 12, numFmt: '0' },
      { header: 'Evaluated', key: 'evaluated_count', width: 12, numFmt: '0' },
      { header: 'Excused', key: 'excused_count', width: 12, numFmt: '0' },
      { header: 'Attendance (%)', key: 'attendance_percentage', width: 16, numFmt: '0.00' },
      { header: 'Threshold (%)', key: 'threshold_percentage', width: 14, numFmt: '0.00' }
    ], data.low_attendance_students || []);

    addStyledSheet(wb, 'Session Attendance History', [
      { header: 'Session Date', key: 'session_date_dt', width: 14, numFmt: 'yyyy-mm-dd' },
      { header: 'Time', key: 'session_time', width: 12 },
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Subject Name', key: 'subject_name', width: 26 },
      { header: 'Type', key: 'session_type', width: 12 },
      { header: 'Topic Covered', key: 'topic_covered', width: 26 },
      { header: 'Roll Number', key: 'roll_number', width: 16 },
      { header: 'Student Name', key: 'student_name', width: 22 },
      { header: 'Status', key: 'status', width: 14 },
      { header: 'Remarks', key: 'remarks', width: 24 }
    ], (data.session_history || []).map(r => ({
      ...r,
      session_date_dt: formatDateValue(r.session_date)
    })));
  } else if (reportType === 'enrollment') {
    addStyledSheet(wb, 'Semester Enrollments', [
      { header: 'Academic Year', key: 'year_name', width: 16 },
      { header: 'Semester', key: 'term_name', width: 22 },
      { header: 'Semester #', key: 'semester_number', width: 12, numFmt: '0' },
      { header: 'Students Enrolled', key: 'students_enrolled', width: 18, numFmt: '0' },
      { header: 'Active Enrolled', key: 'active_enrolled', width: 16, numFmt: '0' },
      { header: 'Completed', key: 'completed_count', width: 12, numFmt: '0' },
      { header: 'Dropped', key: 'dropped_count', width: 12, numFmt: '0' },
      { header: 'Course Offerings', key: 'offerings_count', width: 16, numFmt: '0' }
    ], data.semester_enrollments || []);

    addStyledSheet(wb, 'Course Offerings', [
      { header: 'Subject Code', key: 'subject_code', width: 14 },
      { header: 'Subject Name', key: 'subject_name', width: 28 },
      { header: 'Department', key: 'department', width: 20 },
      { header: 'Credits', key: 'credits', width: 10, numFmt: '0.0' },
      { header: 'Semester', key: 'term_name', width: 20 },
      { header: 'Academic Year', key: 'year_name', width: 16 },
      { header: 'Assigned Teacher', key: 'instructor_name', width: 22 },
      { header: 'Enrolled Students', key: 'enrolled_students_count', width: 18, numFmt: '0' },
      { header: 'Assessments', key: 'assessments_count', width: 14, numFmt: '0' },
      { header: 'Sessions', key: 'sessions_count', width: 12, numFmt: '0' }
    ], data.offering_enrollments || []);

    addStyledSheet(wb, 'Teacher Assignments', [
      { header: 'Teacher Code', key: 'teacher_code', width: 16 },
      { header: 'Teacher Name', key: 'teacher_name', width: 24 },
      { header: 'Department', key: 'department', width: 20 },
      { header: 'Designation', key: 'designation', width: 20 },
      { header: 'Assigned Offerings', key: 'assigned_offerings', width: 18, numFmt: '0' },
      { header: 'Semesters Covered', key: 'semesters_covered', width: 18, numFmt: '0' },
      { header: 'Unique Students Taught', key: 'unique_students_taught', width: 22, numFmt: '0' }
    ], data.teacher_assignments || []);

    addStyledSheet(wb, 'Detailed Enrollments', [
      { header: 'Roll Number', key: 'roll_number', width: 16 },
      { header: 'Student Name', key: 'student_name', width: 24 },
      { header: 'Email', key: 'email', width: 26 },
      { header: 'Student Status', key: 'student_status', width: 16 },
      { header: 'Academic Year', key: 'year_name', width: 16 },
      { header: 'Semester', key: 'term_name', width: 20 },
      { header: 'Enrollment Date', key: 'enrollment_date_dt', width: 16, numFmt: 'yyyy-mm-dd' },
      { header: 'Enrollment Status', key: 'enrollment_status', width: 18 },
      { header: 'Subjects Count', key: 'semester_subjects_count', width: 16, numFmt: '0' }
    ], (data.detailed_enrollments || []).map(r => ({
      ...r,
      enrollment_date_dt: formatDateValue(r.enrollment_date)
    })));
  }

  const buffer = await wb.xlsx.writeBuffer();
  return Buffer.from(buffer);
}

module.exports = {
  buildReportPdfBuffer,
  buildReportExcelBuffer
};
