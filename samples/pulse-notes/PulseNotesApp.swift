import SwiftUI

@main
struct PulseNotesApp: App {
    @StateObject private var store = NotesStore()

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(store)
        }
    }
}

enum Category: String, CaseIterable {
    case all, ideas, tasks

    var title: String { rawValue.capitalized }
}

struct Note: Identifiable {
    let title: String
    let detail: String
    let edited: String
    var memoLength = ""
    var levels: [Int] = []

    var id: String { title }
    var isMemo: Bool { !memoLength.isEmpty }
}

final class NotesStore: ObservableObject {
    @Published var filter: Category = .all
    @Published var drafts: [String] = []
    @Published var pinned: [String] = ["Trailhead packing list"]
    @Published var tasks: [String] = ["Trailhead packing list", "Renew passport"]
    @Published var deleted: [String] = []
    @Published var lastDeleted: String?
    @Published var openNote: String?
    @Published var playing: String?
    @Published var darkMode = false

    let library: [Note] = [
        Note(
            title: "Trailhead packing list",
            detail: "Headlamp and spare batteries\nTwo litres of water each\nPaper map of the north ridge\nLeave the car by 5:40 to beat the heat",
            edited: "9:12 AM"
        ),
        Note(
            title: "Chorus idea, key of D",
            detail: "Hummed on the walk home. The second line should land a beat late.",
            edited: "Yesterday",
            memoLength: "0:42",
            levels: [6, 10, 16, 22, 14, 9, 18, 26, 20, 12, 8, 15, 24, 19, 11, 7, 13, 21, 17, 10, 6, 12, 18, 9]
        ),
        Note(
            title: "A reading app that forgets",
            detail: "What if highlights faded unless you came back to them? The app keeps only what you returned to twice. Everything else quietly leaves.",
            edited: "Tuesday"
        ),
        Note(
            title: "Renew passport",
            detail: "Photos at the pharmacy on Alder Street\nForm DS-82, black ink\nMail by the 14th to make the August trip",
            edited: "Monday"
        ),
        Note(
            title: "Call with Ines",
            detail: "Recorded after the call so I would not lose the order of what we agreed.",
            edited: "Dec 21",
            memoLength: "3:07",
            levels: [8, 12, 9, 14, 20, 17, 11, 7, 10, 16, 23, 18, 13, 9, 6, 11, 15, 21, 25, 16, 12, 8, 10, 7]
        ),
        Note(
            title: "Names for the sourdough starter",
            detail: "Clint Yeastwood\nBread Pitt\nThe Rise of Skywalker",
            edited: "Dec 18"
        ),
    ]

    var notes: [Note] {
        let quick = drafts.map { Note(title: $0, detail: "", edited: "Just now") }
        return quick + library.filter { !deleted.contains($0.title) }
    }

    var visible: [Note] {
        notes.filter { filter == .all || category(of: $0.title) == filter }
    }

    var pinnedNotes: [Note] {
        visible.filter { pinned.contains($0.title) }
    }

    var otherNotes: [Note] {
        visible.filter { !pinned.contains($0.title) }
    }

    func note(titled title: String) -> Note? {
        notes.first(where: { $0.title == title })
    }

    func category(of title: String) -> Category {
        tasks.contains(title) ? Category.tasks : Category.ideas
    }

    func isPinned(_ title: String) -> Bool { pinned.contains(title) }

    func show(_ category: Category) {
        filter = category
    }

    func createPost(_ text: String) {
        guard !text.isEmpty else { return }
        drafts.insert(text, at: 0)
    }

    func open(_ title: String) {
        openNote = title
    }

    func close() {
        openNote = nil
        playing = nil
    }

    func togglePin(_ title: String) {
        if pinned.contains(title) {
            pinned.removeAll { $0 == title }
        } else {
            pinned.append(title)
        }
    }

    func move(_ title: String, to category: Category) {
        if category == .tasks {
            if !tasks.contains(title) {
                tasks.append(title)
            }
        } else {
            tasks.removeAll { $0 == title }
        }
    }

    func delete(_ title: String) {
        if drafts.contains(title) {
            drafts.removeAll { $0 == title }
        } else {
            deleted.append(title)
        }
        lastDeleted = title
        openNote = nil
        playing = nil
    }

    func undoDelete() {
        guard let title = lastDeleted else { return }
        if deleted.contains(title) {
            deleted.removeAll { $0 == title }
        } else {
            drafts.insert(title, at: 0)
        }
        lastDeleted = nil
    }

    func togglePlayback(_ title: String) {
        playing = playing == title ? nil : title
    }

    func toggleDarkMode() {
        darkMode.toggle()
    }
}
