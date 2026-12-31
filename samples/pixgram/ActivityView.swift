import SwiftUI

struct ActivityView: View {
    @EnvironmentObject var store: AppStore

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                Text("Activity")
                    .font(.largeTitle.bold())
                    .padding(.horizontal, 16)
                    .padding(.bottom, 8)
                ForEach(store.activity) { item in
                    ActivityRow(item: item)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.bottom, 84)
        }
    }
}

struct ActivityRow: View {
    @EnvironmentObject var store: AppStore
    let item: ActivityItem

    var body: some View {
        HStack(spacing: 12) {
            Button {
                store.openStory(item.user)
            } label: {
                ZStack(alignment: .bottomTrailing) {
                    AvatarView(photo: store.avatar(item.user), size: 46)
                        .frame(width: 50, height: 50, alignment: .topLeading)
                    kindBadge
                }
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Open story from \(item.user)")
            message
                .font(.subheadline)
                .multilineTextAlignment(.leading)
                .lineLimit(3)
                .frame(maxWidth: .infinity, alignment: .leading)
            if item.kind == "follow" {
                FollowButton(handle: item.user)
            } else {
                Image(store.photo(for: item.post))
                    .resizable()
                    .scaledToFill()
                    .frame(width: 46, height: 46)
                    .clipShape(RoundedRectangle(cornerRadius: 6))
            }
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 7)
    }

    private var message: Text {
        Text(item.user).fontWeight(.semibold)
            + Text(" \(item.text) ")
            + Text(item.time).foregroundColor(.secondary)
    }

    private var kindBadge: some View {
        Image(systemName: badgeIcon)
            .font(.system(size: 10))
            .foregroundColor(.white)
            .frame(width: 20, height: 20)
            .background(item.kind == "like" ? Color.pink : Brand.violet)
            .clipShape(Circle())
    }

    private var badgeIcon: String {
        switch item.kind {
        case "like": return "heart.fill"
        case "comment": return "bubble.right.fill"
        default: return "person.fill"
        }
    }
}

struct FollowButton: View {
    @EnvironmentObject var store: AppStore
    let handle: String

    var body: some View {
        let following = store.isFollowing(handle)
        Button {
            store.toggleFollow(handle)
        } label: {
            Text(following ? "Following" : "Follow")
                .font(.system(size: 14, weight: .semibold))
                .foregroundColor(following ? .primary : .white)
                .frame(width: 92, height: 34)
                .background(following ? Color(.systemGray5) : Brand.violet)
                .clipShape(RoundedRectangle(cornerRadius: 9))
        }
        .buttonStyle(.plain)
    }
}
