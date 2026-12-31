import SwiftUI

struct NoteDetailView: View {
    @EnvironmentObject var store: NotesStore
    let note: Note

    var body: some View {
        VStack(spacing: 0) {
            DetailBar(note: note)
            ScrollView(showsIndicators: false) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(note.edited)
                        .font(.footnote)
                        .foregroundColor(.secondary)
                        .frame(maxWidth: .infinity)
                        .padding(.bottom, 14)
                    Text(note.title)
                        .font(.title.bold())
                    if note.isMemo {
                        MemoPlayer(note: note)
                            .padding(.top, 18)
                    }
                    if !note.detail.isEmpty {
                        Text(note.detail)
                            .font(.body)
                            .lineSpacing(5)
                            .padding(.top, 14)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 20)
                .padding(.top, 4)
                .padding(.bottom, 24)
            }
            DetailToolbar(note: note)
        }
    }
}

struct DetailBar: View {
    @EnvironmentObject var store: NotesStore
    let note: Note

    var body: some View {
        HStack(spacing: 0) {
            Button {
                store.close()
            } label: {
                HStack(spacing: 4) {
                    Image(systemName: "chevron.left")
                        .font(.system(size: 18, weight: .semibold))
                    Text("Notes")
                        .font(.body)
                }
                .frame(minHeight: 44)
            }
            .accessibilityLabel("Back to notes")
            Spacer()
            Button {
                store.togglePin(note.title)
            } label: {
                Image(systemName: store.isPinned(note.title) ? "bookmark.fill" : "bookmark")
                    .font(.system(size: 19))
                    .frame(width: 44, height: 44)
            }
            .accessibilityLabel(store.isPinned(note.title) ? "Unpin note" : "Pin note")
        }
        .buttonStyle(.plain)
        .foregroundColor(.orange)
        .padding(.leading, 10)
        .padding(.trailing, 8)
    }
}

struct MemoPlayer: View {
    @EnvironmentObject var store: NotesStore
    let note: Note

    var body: some View {
        HStack(spacing: 14) {
            Button {
                store.togglePlayback(note.title)
            } label: {
                Image(systemName: store.playing == note.title ? "xmark" : "play.fill")
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundColor(.white)
                    .frame(width: 44, height: 44)
                    .background(Color.orange)
                    .clipShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(store.playing == note.title ? "Stop voice memo" : "Play voice memo")
            HStack(spacing: 3) {
                ForEach(0..<note.levels.count, id: \.self) { index in
                    Capsule()
                        .fill(store.playing == note.title && index < 9 ? Color.orange : Color(.systemGray3))
                        .frame(width: 3, height: CGFloat(note.levels[index]))
                }
            }
            .frame(height: 28)
            Spacer()
            Text(store.playing == note.title ? "0:15" : note.memoLength)
                .font(.subheadline)
                .monospacedDigit()
                .foregroundColor(.secondary)
        }
        .padding(12)
        .background(Color(.secondarySystemBackground))
        .clipShape(RoundedRectangle(cornerRadius: 14))
    }
}

struct DetailToolbar: View {
    @EnvironmentObject var store: NotesStore
    let note: Note

    var body: some View {
        VStack(spacing: 0) {
            Divider()
            HStack(spacing: 12) {
                HStack(spacing: 0) {
                    ForEach([Category.ideas, Category.tasks], id: \.self) { category in
                        Button {
                            store.move(note.title, to: category)
                        } label: {
                            Text(category.title)
                                .font(.system(size: 13, weight: store.category(of: note.title) == category ? .semibold : .regular))
                                .foregroundColor(.primary)
                                .frame(width: 72)
                                .padding(.vertical, 6)
                                .background(store.category(of: note.title) == category ? Color(.systemBackground) : Color.clear)
                                .clipShape(RoundedRectangle(cornerRadius: 7))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Move to \(category.title)")
                    }
                }
                .padding(2)
                .background(Color(.systemGray5))
                .clipShape(RoundedRectangle(cornerRadius: 9))
                Spacer()
                Button(role: .destructive) {
                    store.delete(note.title)
                } label: {
                    Image(systemName: "trash")
                        .font(.system(size: 19))
                        .frame(width: 44, height: 44)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Delete note")
            }
            .padding(.leading, 16)
            .padding(.trailing, 8)
            .padding(.vertical, 4)
        }
        .background(.bar)
    }
}
