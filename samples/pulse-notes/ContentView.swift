import SwiftUI

struct ContentView: View {
    @EnvironmentObject var store: NotesStore

    var body: some View {
        ZStack(alignment: .bottom) {
            Color(.systemBackground)
                .ignoresSafeArea()

            if let title = store.openNote, let note = store.note(titled: title) {
                NoteDetailView(note: note)
            } else {
                NoteListView()
            }

            if let title = store.lastDeleted {
                UndoBar(title: title)
            }
        }
        .tint(Color.orange)
        .preferredColorScheme(store.darkMode ? .dark : .light)
    }
}

struct UndoBar: View {
    @EnvironmentObject var store: NotesStore
    let title: String

    var body: some View {
        HStack(spacing: 12) {
            Text("Deleted \u{201C}\(title)\u{201D}")
                .font(.subheadline)
                .lineLimit(1)
            Spacer()
            Button {
                store.undoDelete()
            } label: {
                Text("Undo")
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(.orange)
                    .frame(minWidth: 44, minHeight: 44)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Undo delete")
        }
        .padding(.leading, 16)
        .padding(.trailing, 8)
        .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 14))
        .shadow(color: .black.opacity(0.12), radius: 10, y: 4)
        .padding(.horizontal, 16)
        .padding(.bottom, 68)
    }
}
