// References for the tracker's content rankings and year-to-date reports.
export function creativeTrackerSources(spreadsheetId) {
  if (typeof spreadsheetId !== "string" ||
      !/^[\w-]{1,256}$/.test(spreadsheetId)) return [];
  const url = "https://docs.google.com/spreadsheets/d/" + spreadsheetId + "/edit#gid=";
  return [
    {title: "Annual unique audiences", url: url + "137071026"},
    {title: "Video leaders", url: url + "1279394094"},
    {title: "Post history", url: url + "137071028"},
    {title: "SMS keyword breakdown", url: url + "1423362088"},
  ];
}
