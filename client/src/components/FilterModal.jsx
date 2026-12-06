import React, { useState, useEffect } from "react";
import { Users, X, RotateCcw, GraduationCap, BookOpen } from "lucide-react";
import { YMCA_BRANCHES, YEARS } from "../utils/constants";

const GENDER_OPTIONS = [
  { label: "Everyone", value: "all", desc: "All JC Bose UST students" },
  { label: "Women", value: "female", desc: "Show female student profiles" },
  { label: "Men", value: "male", desc: "Show male student profiles" },
  { label: "Others", value: "others", desc: "Show non-binary & other profiles" },
];

const FilterModal = ({ isOpen, onClose, filters, onApplyFilters, onResetFilters }) => {
  const [localGender, setLocalGender] = useState(filters?.gender || "all");
  const [localBranch, setLocalBranch] = useState(filters?.branch || "all");
  const [localYear, setLocalYear] = useState(filters?.year || "all");

  useEffect(() => {
    if (isOpen) {
      setLocalGender(filters?.gender || "all");
      setLocalBranch(filters?.branch || "all");
      setLocalYear(filters?.year || "all");
    }
  }, [isOpen, filters]);

  if (!isOpen) return null;

  const handleApply = () => {
    onApplyFilters({ gender: localGender, branch: localBranch, year: localYear });
    onClose();
  };

  const handleReset = () => {
    setLocalGender("all");
    setLocalBranch("all");
    setLocalYear("all");
    onResetFilters();
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fade-in">
      <div className="w-full max-w-sm bg-[#111422] border border-white/10 rounded-3xl p-5 sm:p-6 shadow-2xl space-y-4 animate-slide-up text-white max-h-[90dvh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/10 pb-3.5">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-tr from-[#6366F1] via-[#A855F7] to-[#EC4899] flex items-center justify-center text-white shadow-md shadow-purple-500/25">
              <Users className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-base text-white">Discovery Filters</h3>
              <p className="text-[11px] text-slate-400">Customize who you discover at YMCA</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Gender Options */}
        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400 px-1">Show Me</p>
          {GENDER_OPTIONS.map((g) => {
            const isSelected = localGender === g.value;
            return (
              <button
                key={g.value}
                type="button"
                onClick={() => setLocalGender(g.value)}
                className={`w-full p-3 rounded-2xl text-left border transition-all flex items-center justify-between group ${
                  isSelected
                    ? "bg-gradient-to-r from-purple-500/20 to-pink-500/20 border-purple-500/60 shadow-lg shadow-purple-500/15"
                    : "bg-[#171A2B] border-white/5 hover:border-white/20"
                }`}
              >
                <div>
                  <h4
                    className={`text-xs sm:text-sm font-bold ${
                      isSelected ? "text-white" : "text-slate-300 group-hover:text-white"
                    }`}
                  >
                    {g.label}
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">{g.desc}</p>
                </div>
                <div
                  className={`w-5 h-5 rounded-full border-2 flex items-center justify-center transition-all ${
                    isSelected
                      ? "border-pink-500 bg-gradient-to-tr from-[#6366F1] to-[#EC4899]"
                      : "border-slate-600"
                  }`}
                >
                  {isSelected && <span className="w-2 h-2 rounded-full bg-white" />}
                </div>
              </button>
            );
          })}
        </div>

        {/* Campus Branch & Academic Year Filters */}
        <div className="grid grid-cols-1 gap-3 pt-1">
          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 px-1">
              <GraduationCap className="w-3.5 h-3.5 text-[#A855F7]" />
              <span>Department / Branch</span>
            </label>
            <select
              value={localBranch}
              onChange={(e) => setLocalBranch(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#171A2B] border border-white/10 focus:border-purple-500 focus:outline-none text-xs font-semibold text-white"
            >
              <option value="all">All YMCA Branches</option>
              {YMCA_BRANCHES.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5 px-1">
              <BookOpen className="w-3.5 h-3.5 text-[#EC4899]" />
              <span>Academic Year</span>
            </label>
            <select
              value={localYear}
              onChange={(e) => setLocalYear(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl bg-[#171A2B] border border-white/10 focus:border-purple-500 focus:outline-none text-xs font-semibold text-white"
            >
              <option value="all">All Years</option>
              {YEARS.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* Actions */}
        <div className="flex items-center justify-between pt-3 border-t border-white/10">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-400 hover:text-white text-xs font-semibold transition-all"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset All
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-xs font-semibold transition-all"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={handleApply}
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#6366F1] via-[#A855F7] to-[#EC4899] text-white text-xs font-bold shadow-md shadow-purple-500/25 hover:scale-105 active:scale-95 transition-all"
            >
              Apply
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default FilterModal;
