import SwiftUI

struct ProfileView: View {
    @EnvironmentObject var store: AppStore

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 2), count: 3)

    private var saved: [Post] {
        store.posts.filter { store.isBookmarked($0.id) }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 18) {
                HStack(spacing: 20) {
                    AvatarView(photo: "you", size: 84)
                    ProfileStat(value: "\(9 + store.drafts.count)", label: "Posts")
                    ProfileStat(value: "1,204", label: "Followers")
                    ProfileStat(value: "\(312 + store.followedUsers.count)", label: "Following")
                }
                VStack(alignment: .leading, spacing: 3) {
                    Text("Arjun Mehta")
                        .font(.headline)
                    Text("Weekend photographer. Mostly mountains.")
                        .font(.subheadline)
                        .foregroundColor(.secondary)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Toggle("Dark mode", isOn: $store.darkMode)
                    .padding(14)
                    .background(Color(.secondarySystemBackground))
                    .clipShape(RoundedRectangle(cornerRadius: 12))
                VStack(alignment: .leading, spacing: 10) {
                    Text("Saved")
                        .font(.headline)
                    if saved.isEmpty {
                        Text("Posts you bookmark show up here.")
                            .font(.subheadline)
                            .foregroundColor(.secondary)
                    } else {
                        LazyVGrid(columns: columns, spacing: 2) {
                            ForEach(saved) { post in
                                Image(post.image)
                                    .resizable()
                                    .scaledToFill()
                                    .aspectRatio(1, contentMode: .fill)
                                    .clipped()
                            }
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 84)
        }
    }
}

struct ProfileStat: View {
    let value: String
    let label: String

    var body: some View {
        VStack(spacing: 2) {
            Text(value)
                .font(.headline)
            Text(label)
                .font(.caption)
                .foregroundColor(.secondary)
        }
        .frame(maxWidth: .infinity)
    }
}
