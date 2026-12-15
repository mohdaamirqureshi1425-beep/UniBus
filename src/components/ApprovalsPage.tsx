import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext.tsx';
import type {
  AdminDriverRow,
  AdminParentLinkRow,
  AdminStudentRow,
  CollegeCatalog,
} from '../lib/api.ts';

type EntityTab = 'STUDENTS' | 'DRIVERS' | 'PARENTS';
type StatusFilter = 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL';

export function ApprovalsPage({ collegeId }: { collegeId: string }) {
  const { api } = useAuth();

  const [entityTab, setEntityTab] = useState<EntityTab>('STUDENTS');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('PENDING');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [students, setStudents] = useState<AdminStudentRow[]>([]);
  const [drivers, setDrivers] = useState<AdminDriverRow[]>([]);
  const [parentLinks, setParentLinks] = useState<AdminParentLinkRow[]>([]);
  const [catalog, setCatalog] = useState<CollegeCatalog | null>(null);

  // Student approval assignment modal state
  const [editingStudent, setEditingStudent] = useState<AdminStudentRow | null>(null);
  const [assignRouteId, setAssignRouteId] = useState('');
  const [assignStopId, setAssignStopId] = useState('');
  const [passValidUntil, setPassValidUntil] = useState('2027-05-31');
  const [feesPaidChecked, setFeesPaidChecked] = useState(false);
  const [reviewNotes, setReviewNotes] = useState('');
  const [approvalNotice, setApprovalNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    if (!collegeId) return;
    setLoading(true);
    setError(null);
    try {
      const [approvalsRes, catalogRes] = await Promise.all([
        api.listApprovals(collegeId, statusFilter),
        api.getCollegeCatalog(collegeId),
      ]);
      setStudents(approvalsRes.students);
      setDrivers(approvalsRes.drivers);
      setParentLinks(approvalsRes.parentLinks);
      setCatalog(catalogRes);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load approvals');
    } finally {
      setLoading(false);
    }
  }, [api, collegeId, statusFilter]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredStopsForModal = useMemo(() => {
    if (!catalog) return [];
    if (!assignRouteId) return catalog.stops;
    const allowed = new Set(
      catalog.routeStops.filter((rs) => rs.routeId === assignRouteId).map((rs) => rs.stopId)
    );
    return catalog.stops.filter((s) => allowed.has(s.id));
  }, [catalog, assignRouteId]);

  const q = searchQuery.trim().toLowerCase();

  const filteredStudents = useMemo(
    () =>
      students.filter(
        (s) =>
          !q ||
          s.fullName.toLowerCase().includes(q) ||
          s.rollNumber.toLowerCase().includes(q) ||
          (s.phoneE164 ?? '').toLowerCase().includes(q) ||
          (s.email ?? '').toLowerCase().includes(q)
      ),
    [students, q]
  );

  const filteredDrivers = useMemo(
    () =>
      drivers.filter(
        (d) =>
          !q ||
          d.fullName.toLowerCase().includes(q) ||
          d.employeeCode.toLowerCase().includes(q) ||
          d.licenseNumber.toLowerCase().includes(q)
      ),
    [drivers, q]
  );

  const filteredParents = useMemo(
    () =>
      parentLinks.filter(
        (p) =>
          !q ||
          p.parentName.toLowerCase().includes(q) ||
          p.studentName.toLowerCase().includes(q) ||
          p.studentRollNumber.toLowerCase().includes(q)
      ),
    [parentLinks, q]
  );

  const openStudentApproveModal = (student: AdminStudentRow) => {
    setEditingStudent(student);
    setAssignRouteId(student.assignedRouteId ?? '');
    setAssignStopId(student.assignedStopId ?? '');
    setPassValidUntil(student.passValidUntil ?? '2027-05-31');
    setFeesPaidChecked(student.feesPaid);
    setReviewNotes(student.reviewNotes ?? '');
  };

  const handleConfirmStudentDecision = async (decision: 'APPROVE' | 'REJECT') => {
    if (!editingStudent) return;
    if (decision === 'APPROVE' && !feesPaidChecked) {
      setError('Please verify that student fees have been paid before approving this ID.');
      return;
    }
    setBusyId(editingStudent.id);
    setError(null);
    setApprovalNotice(null);
    try {
      const res = await api.reviewStudent(editingStudent.id, {
        collegeId,
        decision,
        feesPaid: feesPaidChecked,
        assignedRouteId: assignRouteId || null,
        assignedStopId: assignStopId || null,
        passValidUntil: passValidUntil || null,
        reviewNotes: reviewNotes.trim() || undefined,
      });
      if (decision === 'APPROVE') {
        const emailTarget = res.emailDelivery?.to || editingStudent.email || 'registered email';
        const baseMsg = res.emailDelivery?.sent
          ? `Approved ${editingStudent.rollNumber}. Temporary password emailed to ${emailTarget}.`
          : `Approved ${editingStudent.rollNumber}, but email was NOT sent to ${emailTarget}${res.emailDelivery?.error ? ` (${res.emailDelivery.error})` : ''}.`;
        setApprovalNotice(
          res.devTemporaryPassword
            ? `${baseMsg} Dev Temporary Password: ${res.devTemporaryPassword}`
            : baseMsg
        );
      }
      setEditingStudent(null);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update student approval');
    } finally {
      setBusyId(null);
    }
  };

  const handleQuickStudentReject = async (studentId: string) => {
    if (!window.confirm('Reject this student onboarding request?')) return;
    setBusyId(studentId);
    setError(null);
    try {
      await api.reviewStudent(studentId, { collegeId, decision: 'REJECT' });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reject student');
    } finally {
      setBusyId(null);
    }
  };

  const handleDriverDecision = async (driverId: string, decision: 'APPROVE' | 'REJECT') => {
    if (decision === 'REJECT' && !window.confirm('Reject this driver onboarding request?')) return;
    setBusyId(driverId);
    setError(null);
    try {
      await api.reviewDriver(driverId, { collegeId, decision });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update driver approval');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteStudent = async (student: AdminStudentRow) => {
    if (
      !window.confirm(
        `Permanently delete student ${student.fullName} (${student.rollNumber})? This will remove their login ID, pass, and onboarding record permanently.`
      )
    ) {
      return;
    }
    setBusyId(student.id);
    setError(null);
    setApprovalNotice(null);
    try {
      await api.deleteStudent(student.id, collegeId);
      setApprovalNotice(`Permanently deleted student ID ${student.rollNumber} (${student.fullName}).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete student ID');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteDriver = async (driver: AdminDriverRow) => {
    if (
      !window.confirm(
        `Permanently delete driver ${driver.fullName} (${driver.employeeCode})? This cannot be undone.`
      )
    ) {
      return;
    }
    setBusyId(driver.id);
    setError(null);
    setApprovalNotice(null);
    try {
      await api.deleteDriver(driver.id, collegeId);
      setApprovalNotice(`Permanently deleted driver ID ${driver.employeeCode} (${driver.fullName}).`);
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete driver ID');
    } finally {
      setBusyId(null);
    }
  };

  const handleParentDecision = async (linkId: string, decision: 'VERIFY' | 'REVOKE') => {
    if (decision === 'REVOKE' && !window.confirm('Revoke this parent–student link?')) return;
    setBusyId(linkId);
    setError(null);
    try {
      await api.reviewParentLink(linkId, { collegeId, decision });
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update parent link');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Onboarding Approvals</h1>
          <p className="text-sm text-slate-600 mt-1">
            Verify student passes, driver licenses, and parent–student links before granting access.
          </p>
        </div>

        <button
          type="button"
          onClick={loadData}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 bg-white border border-slate-200 rounded-xl p-4">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setEntityTab('STUDENTS')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                entityTab === 'STUDENTS'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Students ({students.length})
            </button>
            <button
              type="button"
              onClick={() => setEntityTab('DRIVERS')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                entityTab === 'DRIVERS'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Drivers ({drivers.length})
            </button>
            <button
              type="button"
              onClick={() => setEntityTab('PARENTS')}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                entityTab === 'PARENTS'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Parent Links ({parentLinks.length})
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map((status) => (
              <button
                key={status}
                type="button"
                onClick={() => setStatusFilter(status)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === status
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {status === 'ALL'
                  ? 'All'
                  : status.charAt(0) + status.slice(1).toLowerCase()}
              </button>
            ))}
          </div>
        </div>

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search name, roll no, phone..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-700/20 focus:border-teal-700"
          />
        </div>
      </div>

      {error && (
        <div role="alert" className="border border-red-200 bg-red-50 text-red-800 rounded-lg px-4 py-3 text-sm">
          {error}
        </div>
      )}

      {approvalNotice && (
        <div
          role="status"
          className="border border-emerald-200 bg-emerald-50 text-emerald-900 rounded-lg px-4 py-3 text-sm font-medium"
        >
          {approvalNotice}
        </div>
      )}

      {/* Data Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3">
            {[1, 2, 3].map((row) => (
              <div key={row} className="h-10 bg-slate-100 rounded animate-pulse" />
            ))}
          </div>
        ) : entityTab === 'STUDENTS' ? (
          filteredStudents.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No student onboarding records match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Enrolment No (ID)</th>
                    <th className="py-3 px-4">Student &amp; Program</th>
                    <th className="py-3 px-4">Route &amp; Stop</th>
                    <th className="py-3 px-4">Status &amp; Fees</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredStudents.map((student) => (
                    <tr key={student.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {student.rollNumber}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{student.fullName}</div>
                        <div className="text-xs text-slate-500">
                          {[
                            student.department,
                            student.academicYear ? `Year ${student.academicYear}` : null,
                            student.email,
                            student.phoneE164,
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700">
                        {student.routeCode ? (
                          <span>
                            <strong className="font-mono">{student.routeCode}</strong>
                            {student.stopName ? ` · ${student.stopName}` : ''}
                          </span>
                        ) : (
                          <span className="text-slate-400">Unassigned</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            student.approvalStatus === 'APPROVED'
                              ? 'text-emerald-700'
                              : student.approvalStatus === 'REJECTED'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {student.approvalStatus}
                        </span>
                        <span className="text-slate-400">
                          {' '}· {student.feesPaid ? 'Fees Paid' : 'Fees Unverified'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        <button
                          type="button"
                          disabled={busyId === student.id}
                          onClick={() => openStudentApproveModal(student)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-md transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Approve / Assign</span>
                        </button>
                        {student.approvalStatus !== 'REJECTED' && (
                          <button
                            type="button"
                            disabled={busyId === student.id}
                            onClick={() => handleQuickStudentReject(student.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-md transition-colors"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Reject</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === student.id}
                          onClick={() => handleDeleteStudent(student)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-50 rounded-md transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : entityTab === 'DRIVERS' ? (
          filteredDrivers.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              No driver onboarding records match the current filter.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Emp Code</th>
                    <th className="py-3 px-4">Driver & Contact</th>
                    <th className="py-3 px-4">License & Expiry</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDrivers.map((driver) => (
                    <tr key={driver.id} className="hover:bg-slate-50/80">
                      <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {driver.employeeCode}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-medium text-slate-900">{driver.fullName}</div>
                        <div className="text-xs text-slate-500">
                          {[driver.phoneE164, driver.email].filter(Boolean).join(' · ')}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-xs text-slate-700 font-mono tabular-nums">
                        {driver.licenseNumber} · Exp {driver.licenseExpiryDate}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        <span
                          className={`font-medium ${
                            driver.approvalStatus === 'APPROVED'
                              ? 'text-emerald-700'
                              : driver.approvalStatus === 'REJECTED'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {driver.approvalStatus}
                        </span>
                        <span className="text-slate-400"> · {driver.status}</span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                        {driver.approvalStatus !== 'APPROVED' && (
                          <button
                            type="button"
                            disabled={busyId === driver.id}
                            onClick={() => handleDriverDecision(driver.id, 'APPROVE')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-md transition-colors"
                          >
                            <Check className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Approve</span>
                          </button>
                        )}
                        {driver.approvalStatus !== 'REJECTED' && (
                          <button
                            type="button"
                            disabled={busyId === driver.id}
                            onClick={() => handleDriverDecision(driver.id, 'REJECT')}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-md transition-colors"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>Reject</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={busyId === driver.id}
                          onClick={() => handleDeleteDriver(driver)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-800 bg-red-50 border border-red-200 hover:bg-red-100 disabled:opacity-50 rounded-md transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : filteredParents.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No parent–student link requests match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4">Parent / Guardian</th>
                  <th className="py-3 px-4">Linked Student</th>
                  <th className="py-3 px-4">Relationship</th>
                  <th className="py-3 px-4">Verification</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredParents.map((link) => (
                  <tr key={link.id} className="hover:bg-slate-50/80">
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{link.parentName}</div>
                      <div className="text-xs text-slate-500">
                        {[link.parentPhone, link.parentEmail].filter(Boolean).join(' · ')}
                      </div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-medium text-slate-900">{link.studentName}</div>
                      <div className="text-xs font-mono text-slate-500 tabular-nums">
                        {link.studentRollNumber}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">{link.relationship}</td>
                    <td className="py-3 px-4 text-xs whitespace-nowrap">
                      <span
                        className={`font-medium ${
                          link.verificationStatus === 'VERIFIED'
                            ? 'text-emerald-700'
                            : link.verificationStatus === 'REVOKED'
                              ? 'text-red-700'
                              : 'text-amber-700'
                        }`}
                      >
                        {link.verificationStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap space-x-2">
                      {link.verificationStatus !== 'VERIFIED' && (
                        <button
                          type="button"
                          disabled={busyId === link.id}
                          onClick={() => handleParentDecision(link.id, 'VERIFY')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-md transition-colors"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Verify</span>
                        </button>
                      )}
                      {link.verificationStatus !== 'REVOKED' && (
                        <button
                          type="button"
                          disabled={busyId === link.id}
                          onClick={() => handleParentDecision(link.id, 'REVOKE')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 border border-red-200 hover:bg-red-50 disabled:opacity-50 rounded-md transition-colors"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>Revoke</span>
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Student Route/Stop Assignment & Approval Modal */}
      {editingStudent && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-lg p-6 space-y-5 shadow-lg">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-lg font-semibold text-slate-900">
                  Approve Student · {editingStudent.rollNumber}
                </h2>
                <p className="text-sm text-slate-500">{editingStudent.fullName}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
                aria-label="Close modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Assigned Route</label>
                <select
                  value={assignRouteId}
                  onChange={(e) => {
                    setAssignRouteId(e.target.value);
                    setAssignStopId('');
                  }}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">No route assigned</option>
                  {(catalog?.routes ?? []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.code} — {r.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Assigned Stop</label>
                <select
                  value={assignStopId}
                  onChange={(e) => setAssignStopId(e.target.value)}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
                >
                  <option value="">No stop assigned</option>
                  {filteredStopsForModal.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.code} — {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Pass Valid Until (IST)
                </label>
                <input
                  type="date"
                  value={passValidUntil}
                  onChange={(e) => setPassValidUntil(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs space-y-1">
                <div>
                  <span className="text-slate-500">Program &amp; Year:</span>{' '}
                  <span className="font-medium text-slate-900">
                    {editingStudent.department || 'Not specified'}
                    {editingStudent.academicYear ? ` · Year ${editingStudent.academicYear}` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Email ID:</span>{' '}
                  <span className="font-medium text-slate-900">
                    {editingStudent.email || 'Not provided'}
                  </span>
                </div>
              </div>

              <label className="flex items-start gap-2.5 p-3 rounded-lg border border-teal-200 bg-teal-50/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={feesPaidChecked}
                  onChange={(e) => setFeesPaidChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-700"
                />
                <span className="text-sm text-slate-800">
                  <strong className="font-semibold">Fees Paid Verified</strong> — Confirm transport fee payment before approving ID and sending temporary password email.
                </span>
              </label>

              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">
                  Review Notes (optional)
                </label>
                <input
                  type="text"
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="Fee receipt verified"
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingStudent(null)}
                className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === editingStudent.id}
                onClick={() => handleConfirmStudentDecision('APPROVE')}
                className="px-4 py-2 text-sm font-semibold text-white bg-teal-700 hover:bg-teal-800 disabled:opacity-50 rounded-lg"
              >
                {busyId === editingStudent.id ? 'Saving...' : 'Approve & Activate Pass'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
