import SwiftUI

struct NoteListView: View {
    @EnvironmentObject var store: NotesStore

    var body: some View {
        VStack(spacing: 0) {
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    ListHeader()
                    CategoryPicker()
                        .padding(.horizontal, 16)
                        .padding(.top, 14)

                    if store.visible.isEmpty {
                        EmptyNotes()
                    }
                    if !store.pinnedNotes.isEmpty {
                        NoteSection(title: "Pinned", notes: store.pinnedNotes)
                    }
                    if !store.otherNotes.isEmpty {
                        NoteSection(title: store.pinnedNotes.isEmpty ? "" : "Notes", notes: store.otherNotes)
                    }
                }
                .padding(.bottom, 24)
            }
            Composer()
        }
    }
}

struct ListHeader: View {
    @EnvironmentObject var store: NotesStore

    var body: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Notes")
                    .font(.largeTitle.bold())
                Text(store.notes.count == 1 ? "1 note" : "\(store.notes.count) notes")
                    .font(.subheadline)
                    .foregroundColor(.secondary)
            }
            Spacer()
            Button {
                store.toggleDarkMode()
            } label: {
                Image(systemName: store.darkMode ? "sun.max" : "moon")
                    .font(.system(size: 20))
                    .foregroundColor(.orange)
                    .frame(width: 44, height: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(store.darkMode ? "Use light appearance" : "Use dark appearance")
        }
        .padding(.leading, 20)
        .padding(.trailing, 10)
        .padding(.top, 8)
    }
}

struct CategoryPicker: View {
    @EnvironmentObject var store: NotesStore

    var body: some View {
        HStack(spacing: 0) {
            ForEach(Category.allCases, id: \.self) { category in
                Button {
                    store.show(category)
                } label: {
                    Text(category.title)
                        .font(.system(size: 13, weight: store.filter == category ? .semibold : .regular))
                        .foregroundColor(.primary)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 6)
                        .background(store.filter == category ? Color(.systemBackground) : Color.clear)
                        .clipShape(RoundedRectangle(cornerRadius: 7))
                        .shadow(color: .black.opacity(store.filter == category ? 0.1 : 0), radius: 2, y: 1)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(2)
        .background(Color(.systemGray5))
        .clipShape(RoundedRectangle(cornerRadius: 9))
    }
}

struct NoteSection: View {
    let title: String
    let notes: [Note]

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if !title.isEmpty {
                Text(title)
                    .font(.title3.bold())
                    .padding(.horizontal, 20)
                    .padding(.top, 26)
                    .padding(.bottom, 8)
            } else {
                Spacer()
                    .frame(height: 16)
            }
            VStack(spacing: 0) {
                ForEach(notes, id: \.title) { note in
                    NoteRow(note: note)
                    if note.title != notes.last?.title {
                        Divider()
                            .padding(.leading, 16)
                    }
                }
            }
            .background(Color(.secondarySystemBackground))
            .clipShape(RoundedRectangle(cornerRadius: 12))
            .padding(.horizontal, 16)
        }
    }
}

struct NoteRow: View {
    @EnvironmentObject var store: NotesStore
    let note: Note

    var body: some View {
        Button {
            store.open(note.title)
        } label: {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(note.title)
                        .font(.headline)
                        .foregroundColor(.primary)
                        .lineLimit(1)
                    HStack(spacing: 6) {
                        Text(note.edited)
                            .foregroundColor(.primary.opacity(0.7))
                            .fixedSize()
                        if note.isMemo {
                            Image(systemName: "play.fill")
                                .font(.system(size: 9))
                            Text(note.memoLength)
                                .monospacedDigit()
                        } else {
                            Text(note.detail.isEmpty ? "No additional text" : note.detail)
                                .lineLimit(1)
                        }
                    }
                    .font(.subheadline)
                    .foregroundColor(.secondary)
                }
                Spacer()
                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundColor(Color(.systemGray3))
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 11)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .buttonStyle(.plain)
    }
}

struct EmptyNotes: View {
    @EnvironmentObject var store: NotesStore

    var body: some View {
        VStack(spacing: 6) {
            Text(store.filter == .all ? "No notes" : "No \(store.filter.title.lowercased())")
                .font(.title3.bold())
            Text("Write one below and it will appear here.")
                .font(.subheadline)
                .foregroundColor(.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 96)
    }
}

struct Composer: View {
    @EnvironmentObject var store: NotesStore
    @State private var caption = ""

    var body: some View {
        VStack(spacing: 0) {
            Divider()
            HStack(spacing: 10) {
                TextField("New note", text: $caption)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 9)
                    .background(Color(.secondarySystemBackground))
                    .clipShape(Capsule())
                Button {
                    store.createPost(caption)
                    caption = ""
                } label: {
                    Text("Save")
                        .font(.body.weight(.semibold))
                        .foregroundColor(.orange)
                        .frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.plain)
            }
            .padding(.leading, 16)
            .padding(.trailing, 12)
            .padding(.vertical, 6)
        }
        .background(.bar)
    }
}
