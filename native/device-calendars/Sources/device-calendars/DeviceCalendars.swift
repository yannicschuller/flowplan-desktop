// Flowplan's helper for the Mac's calendars (EventKit): every account the
// Mac has – iCloud, Exchange, Google added in macOS, "On My Mac",
// subscriptions. It only ever reads. The app (device-calendars.js) starts it
// with one command and reads one JSON object from stdout:
//
//   status                  {"access":"granted"}   (granted, not-determined,
//                           denied, restricted, write-only)
//   request                 asks for full access (the system's prompt, under
//                           Flowplan's name), then like status
//   calendars               {"access":"granted","calendars":[{"id","title",
//                           "color":"#rrggbb","account","accountType",
//                           "kind"}]}
//   events --start <ISO> --end <ISO> --calendar <id> [--calendar <id> …]
//                           {"access":"granted","events":[{"calendarId","id",
//                           "occurrence","title","allDay","start","end" |
//                           "startDay","lastDay","location","notes","url",
//                           "timeZone","status"}]}
//   watch                   one line {"type":"changed"} whenever the
//                           calendars change (EKEventStoreChanged); ends
//                           when stdin closes
//
// Without access every command but status/request answers
// {"access":"…","error":"no-access"}. Times are ISO 8601 in UTC; all-day
// events carry their first and last day (YYYY-MM-DD, this Mac's calendar),
// recurring events come as one entry per occurrence. Nothing here touches the
// network or writes to a calendar.
import CoreGraphics
import EventKit
import Foundation

enum Out {
  static func line(_ object: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(object),
      var data = try? JSONSerialization.data(withJSONObject: object, options: [])
    else { return }
    data.append(0x0A)
    FileHandle.standardOutput.write(data)
  }
  static func finish(_ object: [String: Any]) -> Never {
    line(object)
    exit(0)
  }
  static func fail(_ code: String, _ message: String) -> Never {
    line(["error": code, "message": message])
    exit(1)
  }
}

let iso: ISO8601DateFormatter = {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime]
  formatter.timeZone = TimeZone(identifier: "UTC")
  return formatter
}()
let isoFractional: ISO8601DateFormatter = {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return formatter
}()
func parseDate(_ text: String) -> Date? {
  return iso.date(from: text) ?? isoFractional.date(from: text)
}
// A day of this Mac's calendar, as YYYY-MM-DD.
func dayOf(_ date: Date) -> String {
  let parts = Calendar.current.dateComponents([.year, .month, .day], from: date)
  return String(format: "%04d-%02d-%02d", parts.year ?? 1970, parts.month ?? 1, parts.day ?? 1)
}

func accessName() -> String {
  let status = EKEventStore.authorizationStatus(for: .event)
  if #available(macOS 14.0, *) {
    if status == .fullAccess { return "granted" }
    if status == .writeOnly { return "write-only" }
  }
  switch status {
  case .notDetermined: return "not-determined"
  case .restricted: return "restricted"
  case .denied: return "denied"
  default:
    // .authorized before macOS 14 (full access).
    if status.rawValue == 3 { return "granted" }
    return "denied"
  }
}

func requestAccess(_ store: EKEventStore) {
  let done = DispatchSemaphore(value: 0)
  if #available(macOS 14.0, *) {
    store.requestFullAccessToEvents { _, _ in done.signal() }
  } else {
    store.requestAccess(to: .event) { _, _ in done.signal() }
  }
  // The person answers the system's prompt: up to ten minutes.
  _ = done.wait(timeout: .now() + 600)
}

func hexColor(_ color: CGColor?) -> String? {
  guard let color = color,
    let srgb = CGColorSpace(name: CGColorSpace.sRGB),
    let converted = color.converted(to: srgb, intent: .defaultIntent, options: nil),
    let parts = converted.components, parts.count >= 3
  else { return nil }
  let byte = { (value: CGFloat) -> Int in max(0, min(255, Int((value * 255).rounded()))) }
  return String(format: "#%02x%02x%02x", byte(parts[0]), byte(parts[1]), byte(parts[2]))
}

func accountType(_ source: EKSource?) -> String {
  guard let source = source else { return "other" }
  switch source.sourceType {
  case .local: return "local"
  case .exchange: return "exchange"
  case .calDAV: return "caldav"
  case .mobileMe: return "icloud"
  case .subscribed: return "subscribed"
  case .birthdays: return "birthdays"
  default: return "other"
  }
}

func kindOf(_ calendar: EKCalendar) -> String {
  switch calendar.type {
  case .subscription: return "subscription"
  case .birthday: return "birthdays"
  default: return "calendar"
  }
}

func requireAccess() {
  let access = accessName()
  if access != "granted" { Out.finish(["access": access, "error": "no-access"]) }
}

func calendars(_ store: EKEventStore) -> Never {
  requireAccess()
  var list: [[String: Any]] = []
  for calendar in store.calendars(for: .event) {
    var entry: [String: Any] = [
      "id": calendar.calendarIdentifier,
      "title": calendar.title,
      "account": calendar.source?.title ?? "",
      "accountType": accountType(calendar.source),
      "kind": kindOf(calendar),
    ]
    if let color = hexColor(calendar.cgColor) { entry["color"] = color }
    list.append(entry)
  }
  Out.finish(["access": "granted", "calendars": list])
}

func events(_ store: EKEventStore, _ args: [String]) -> Never {
  requireAccess()
  var start: Date?
  var end: Date?
  var ids: [String] = []
  var index = 0
  while index < args.count {
    let name = args[index]
    let value = index + 1 < args.count ? args[index + 1] : ""
    switch name {
    case "--start": start = parseDate(value)
    case "--end": end = parseDate(value)
    case "--calendar": ids.append(value)
    default: Out.fail("usage", "unknown argument \(name)")
    }
    index += 2
  }
  guard let from = start, let to = end, from < to else { Out.fail("usage", "--start and --end (ISO 8601) are needed") }
  let wanted = Set(ids)
  let chosen = store.calendars(for: .event).filter { wanted.contains($0.calendarIdentifier) }
  if chosen.isEmpty { Out.finish(["access": "granted", "events": []]) }
  // EventKit answers at most four years at once; the app asks for about 13 months.
  let predicate = store.predicateForEvents(withStart: from, end: to, calendars: chosen)
  var list: [[String: Any]] = []
  for event in store.events(matching: predicate) {
    let identifier: String = event.eventIdentifier ?? event.calendarItemIdentifier
    let starts: Date = event.startDate ?? from
    let ends: Date = event.endDate ?? starts
    let occurrence: Date = event.occurrenceDate ?? starts
    var entry: [String: Any] = [
      "calendarId": event.calendar?.calendarIdentifier ?? "",
      "id": identifier,
      "occurrence": iso.string(from: occurrence),
      "title": event.title ?? "",
      "allDay": event.isAllDay,
    ]
    if event.isAllDay {
      // EventKit ends an all-day event at the last second of its last day.
      let last = ends > starts ? ends.addingTimeInterval(-1) : starts
      entry["startDay"] = dayOf(starts)
      entry["lastDay"] = dayOf(last)
    } else {
      entry["start"] = iso.string(from: starts)
      entry["end"] = iso.string(from: ends)
    }
    if let location = event.location, !location.isEmpty { entry["location"] = location }
    if let notes = event.notes, !notes.isEmpty { entry["notes"] = notes }
    if let url = event.url?.absoluteString, !url.isEmpty { entry["url"] = url }
    if let zone = event.timeZone?.identifier { entry["timeZone"] = zone }
    if event.status == .canceled { entry["status"] = "canceled" }
    list.append(entry)
  }
  Out.finish(["access": "granted", "events": list])
}

func watch(_ store: EKEventStore) -> Never {
  NotificationCenter.default.addObserver(forName: .EKEventStoreChanged, object: store, queue: .main) { _ in
    Out.line(["type": "changed"])
  }
  // The app went away (or stopped the watch): stdin closes, the helper ends.
  DispatchQueue.global().async {
    while readLine() != nil {}
    exit(0)
  }
  Out.line(["type": "watching", "access": accessName()])
  RunLoop.main.run()
  exit(0)
}

@main
enum DeviceCalendars {
  static func main() {
    let arguments = Array(CommandLine.arguments.dropFirst())
    let command = arguments.first ?? ""
    let store = EKEventStore()
    switch command {
    case "status":
      Out.finish(["access": accessName()])
    case "request":
      if accessName() == "not-determined" { requestAccess(store) }
      Out.finish(["access": accessName()])
    case "calendars":
      calendars(store)
    case "events":
      events(store, Array(arguments.dropFirst()))
    case "watch":
      watch(store)
    default:
      Out.fail("usage", "device-calendars status | request | calendars | events --start <ISO> --end <ISO> --calendar <id> … | watch")
    }
  }
}
