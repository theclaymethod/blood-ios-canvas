import SwiftUI

struct ExploreView: View {
    @EnvironmentObject var store: AppStore
    @State private var query = ""

    private let columns = Array(repeating: GridItem(.flexible(), spacing: 2), count: 3)
    private let photos = ["coast", "dunes", "aurora", "cafe", "yosemite", "city", "alpine", "forest", "cafe", "dunes", "coast", "alpine", "city", "aurora", "forest"]

    private var matches: [String] {
        query.isEmpty ? photos : photos.filter { $0.contains(query.lowercased()) }
    }

    var body: some View {
        VStack(spacing: 10) {
            HStack(spacing: 8) {
                Image(systemName: "magnifyingglass")
                    .font(.system(size: 16))
                    .foregroundColor(.secondary)
                TextField("Search photos", text: $query)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 9)
            .background(Color(.secondarySystemBackground))
            .clipShape(RoundedRectangle(cornerRadius: 11))
            .padding(.horizontal, 16)
            ScrollView {
                if matches.isEmpty {
                    Text("No photos match \"\(query)\"")
                        .foregroundColor(.secondary)
                        .padding(.top, 80)
                } else {
                    LazyVGrid(columns: columns, spacing: 2) {
                        ForEach(matches.indices, id: \.self) { index in
                            Image(matches[index])
                                .resizable()
                                .scaledToFill()
                                .aspectRatio(1, contentMode: .fill)
                                .clipped()
                        }
                    }
                    .padding(.bottom, 84)
                }
            }
        }
        .padding(.top, 4)
    }
}
